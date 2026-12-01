import { test } from '@japa/runner'
import type { AccountKitConfig } from '@kevinjohn/adonisjs-account-kit'
import { withInvitationEvidence } from '@kevinjohn/adonisjs-account-admission'
import {
  accessControlKitCallbacks,
  type AccessControlKitCallbackOptions,
} from '../src/account_kit/main.ts'

test('composes callback functions with Account Kit', ({ expectTypeOf }) => {
  const kitCallbacks = accessControlKitCallbacks({ admission: 'required' })

  type CallbackConfig = Pick<
    AccountKitConfig,
    'authorize' | 'onInvitationAccepted' | 'onAccountDeletingTransaction' | 'exportAccountData'
  >
  const callbacks = {
    authorize: kitCallbacks.authorize,
    onInvitationAccepted: withInvitationEvidence(kitCallbacks.onInvitationAccepted),
    onAccountDeletingTransaction: kitCallbacks.onAccountDeletingTransaction,
    exportAccountData: kitCallbacks.exportAccountData,
  }
  expectTypeOf(callbacks).toExtend<CallbackConfig>()

  const composed = accessControlKitCallbacks({
    admission: 'optional',
    onInvitationAccepted: kitCallbacks.onInvitationAccepted,
  })
  expectTypeOf(composed).toEqualTypeOf<typeof kitCallbacks>()

  expectTypeOf<AccessControlKitCallbackOptions['admission']>().toEqualTypeOf<
    'required' | 'optional' | false | undefined
  >()

  expectTypeOf<{ lazy: true }>().not.toExtend<
    NonNullable<Parameters<typeof accessControlKitCallbacks>[0]>
  >()
})
