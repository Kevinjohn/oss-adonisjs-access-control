import type { AccountKitConfig, AuthorizationCallbacks } from '@kevinjohn/adonisjs-account-kit'

/**
 * Options of `accessControlKitCallbacks`.
 *
 * @example
 * ```ts
 * const options: AccessControlKitCallbackOptions = { admission: 'required' }
 * const callbacks = accessControlKitCallbacks(options)
 * ```
 */
export interface AccessControlKitCallbackOptions {
  /** Existing app callback to run after the package's, in the same transaction. */
  onInvitationAccepted?: AccountKitConfig['onInvitationAccepted']
  /** Existing app callback to run after the package removes memberships, in the same transaction. */
  onAccountDeletingTransaction?: AccountKitConfig['onAccountDeletingTransaction']
  /**
   * `'required'` denies invitation authorization without the admission provider.
   * `'optional'` (the default, also accepted as `true`) checks admission when registered.
   * `false` authorizes solely through the Access Control membership and role rules.
   */
  admission?: 'required' | 'optional' | boolean
}

/** The callbacks to spread into `defineConfig` in `config/account_kit.ts`. */
export interface AccessControlKitCallbacks {
  /** `invite`, `manageInvitation` and `listInvitations`, each a plain read that never locks. */
  authorize: AuthorizationCallbacks
  /** Creates the membership an accepted team invitation grants, then runs the app's callback. */
  onInvitationAccepted: NonNullable<AccountKitConfig['onInvitationAccepted']>
  /** Removes the user's memberships (refusing an active owner), then runs the app's callback. */
  onAccountDeletingTransaction: NonNullable<AccountKitConfig['onAccountDeletingTransaction']>
  /** The user's memberships for the kit's account export. */
  exportAccountData: NonNullable<AccountKitConfig['exportAccountData']>
}
