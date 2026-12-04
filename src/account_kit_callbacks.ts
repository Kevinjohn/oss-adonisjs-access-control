/**
 * Account Kit callbacks: invitation authorization, acceptance, account deletion and export.
 * Specification section 9. The callbacks are created in `config/account_kit.ts`, before any
 * provider boots, so they resolve `AccessControl` from the container on every call.
 */
import { InvalidArgumentsException } from '@adonisjs/core/exceptions'
import app from '@adonisjs/core/services/app'
import type { AccountUser, Trx } from '@kevinjohn/adonisjs-account-kit'
import type { AccessControl } from './define.ts'
import { debugScope } from './debug.ts'
import { E_ACCESS_CONTROL_INVALID_INPUT, E_ACCESS_CONTROL_SCOPE_NOT_FOUND } from './errors.ts'
import { isCanonicalKey } from './keys.ts'
import type { Membership, UserKey } from './types.ts'

import type {
  AccessControlKitCallbackOptions,
  AccessControlKitCallbacks,
} from './account_kit_types.ts'

/** The part of the optional `AccountAdmission` service the callbacks use. */
interface AdmissionService {
  isAdmitted(userId: UserKey, trx?: Trx): Promise<boolean>
}

const admissionBinding = 'admission'

async function resolveAccessControl(): Promise<AccessControl> {
  return app.container.make('access_control.manager')
}

type AdmissionMode = NonNullable<AccessControlKitCallbackOptions['admission']>

function resolveAdmissionMode(mode: unknown): AdmissionMode {
  switch (mode) {
    case undefined:
      return 'optional'
    case 'required':
    case 'optional':
    case false:
      return mode
    default:
      throw new InvalidArgumentsException(
        "access-control: admission must be 'required', 'optional' or false"
      )
  }
}

async function checkAdmission({
  userId,
  trx,
  mode,
}: {
  userId: UserKey
  trx: Trx | undefined
  mode: AdmissionMode
}): Promise<boolean> {
  if (mode === false) return true
  if (!app.container.hasBinding(admissionBinding)) return mode === 'optional'
  const admission = (await app.container.make(admissionBinding)) as AdmissionService
  return admission.isAdmitted(userId, trx)
}

/**
 * `scope` when it is spelled the way the package normalises keys (specification 5.1); otherwise
 * null. The kit stores invitation scopes as given and accepts them in that order, so an alias
 * (an upper-case UUID) would make the kit's acceptance order differ from the package's lock
 * order. Team invitations are authorised and honoured for the canonical spelling only.
 */
function readCanonicalInvitationScope(
  access: AccessControl,
  scope: string | null | undefined
): string | null {
  if (scope === null || scope === undefined) return null
  return isCanonicalKey(access.config.scope.keyType, scope) ? scope : null
}

interface InvitationSubject {
  actor: AccountUser
  scope: string | null | undefined
  trx: Trx | undefined
}

interface InvitationManagementSubject extends InvitationSubject {
  admission: AdmissionMode
}

/** The actor's active membership in `scope`, read through `trx` without locking; null otherwise. */
async function getActiveMembership(
  { actor, scope, trx }: InvitationSubject,
  access: AccessControl
): Promise<Membership | null> {
  const canonical = readCanonicalInvitationScope(access, scope)
  if (canonical === null) return null
  try {
    const membership = await access.memberships.getMembershipInRequiredInvitationScope(
      canonical,
      actor.id,
      trx
    )
    return membership !== null && membership.status === 'active' ? membership : null
  } catch (error) {
    if (error instanceof E_ACCESS_CONTROL_INVALID_INPUT) {
      debugScope('invitation callback denied the actor: %s', error.message)
      return null
    }
    if (error instanceof E_ACCESS_CONTROL_SCOPE_NOT_FOUND) return null
    throw error
  }
}

/** The admitted actor's active membership when it grants invitation management. */
async function getInvitationManagerMembership(
  { actor, scope, trx, admission }: InvitationManagementSubject,
  access: AccessControl
): Promise<Membership | null> {
  const membership = await getActiveMembership({ actor, scope, trx }, access)
  if (membership === null || !access.can(membership.role, 'invitations:manage')) return null
  if (!(await checkAdmission({ userId: actor.id, trx, mode: admission }))) return null
  return membership
}

/** Checks whether the actor can invite someone with the given role into the scope. */
async function checkInvitationPermission({
  role,
  ...subject
}: InvitationManagementSubject & { role: string }): Promise<boolean> {
  const access = await resolveAccessControl()
  if (access.rank(role) < 0 || role === access.ownerRole) return false
  const membership = await getInvitationManagerMembership(subject, access)
  return membership !== null && access.rank(role) <= access.rank(membership.role)
}

/**
 * Builds the Account Kit callbacks backed by the application's `AccessControl`. Call it in
 * `config/account_kit.ts`; nothing is resolved until the kit calls a callback.
 *
 * @example
 * ```ts
 * import { accessControlKitCallbacks } from '@kevinjohn/adonisjs-access-control/account-kit'
 * import { defineConfig } from '@kevinjohn/adonisjs-account-kit'
 *
 * export default defineConfig({
 *   ...accountOptions,
 *   ...accessControlKitCallbacks({ admission: 'required' }),
 * })
 * ```
 */
export function accessControlKitCallbacks(
  options: AccessControlKitCallbackOptions = {}
): AccessControlKitCallbacks {
  return new AccountKitCallbacks(options)
}

class AccountKitCallbacks implements AccessControlKitCallbacks {
  readonly authorize: AccessControlKitCallbacks['authorize']
  readonly onInvitationAccepted: AccessControlKitCallbacks['onInvitationAccepted']
  readonly onAccountDeletingTransaction: AccessControlKitCallbacks['onAccountDeletingTransaction']
  readonly exportAccountData: AccessControlKitCallbacks['exportAccountData']

  constructor(options: AccessControlKitCallbackOptions) {
    const admission = resolveAdmissionMode(options.admission)
    this.authorize = {
      async invite(actor, role, context) {
        return checkInvitationPermission({
          actor,
          role,
          scope: context?.scope,
          trx: context?.trx,
          admission,
        })
      },
      async manageInvitation(actor, invitation, context) {
        return checkInvitationPermission({
          actor,
          role: invitation.role,
          scope: invitation.scope,
          trx: context?.trx,
          admission,
        })
      },
      async listInvitations(actor, context) {
        const access = await resolveAccessControl()
        const membership = await getInvitationManagerMembership(
          { actor, scope: context?.scope, trx: context?.trx, admission },
          access
        )
        return membership !== null
      },
    }
    this.onInvitationAccepted = async (user, invitation, trx) => {
      const scope = invitation.scope
      if (scope !== null && scope !== undefined) {
        const access = await resolveAccessControl()
        if (readCanonicalInvitationScope(access, scope) === null)
          throw new E_ACCESS_CONTROL_INVALID_INPUT(
            `invitation ${invitation.id}: scope must be a canonical ${access.config.scope.keyType} key`
          )
        await access.memberships.acceptInvitation({
          scopeId: scope,
          userId: user.id,
          role: invitation.role,
          invitationId: invitation.id,
          trx,
        })
      }
      await options.onInvitationAccepted?.(user, invitation, trx)
    }
    this.onAccountDeletingTransaction = async (user, trx) => {
      const access = await resolveAccessControl()
      await access.memberships.prepareAccountDeletion({ userId: user.id, trx })
      await options.onAccountDeletingTransaction?.(user, trx)
    }
    this.exportAccountData = async (user, trx) => {
      const access = await resolveAccessControl()
      return access.memberships.exportFor({ userId: user.id, trx })
    }
  }
}
