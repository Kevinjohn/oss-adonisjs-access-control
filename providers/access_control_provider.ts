import type { ApplicationService } from '@adonisjs/core/types'
import { AccessControl, releaseAttachment } from '../src/define.ts'
import { InvalidArgumentsException } from '@adonisjs/core/exceptions'
import { createKitRunner } from '../src/kit_transaction.ts'

/**
 * Binds the `AccessControl` instance that `config/access_control.ts` exports as a container
 * singleton with the database attached, and resolves it at boot so a bad config fails early.
 */
export default class AccessControlProvider {
  /** Releases the database this provider attached; set once the binding resolves. */
  #release?: () => void

  constructor(protected app: ApplicationService) {}

  /** Bind `AccessControl` under `access_control.manager` as a lazy singleton. */
  register(): void {
    this.app.container.singleton('access_control.manager', async (resolver) => {
      const config = this.app.config.get<unknown>('access_control')
      if (!(config instanceof AccessControl))
        throw new InvalidArgumentsException(
          'access-control: config/access_control.ts must export the result of defineConfig()'
        )
      const db = await resolver.make('lucid.db')
      const access = config.attach(db, createKitRunner(db))
      const service = access.memberships
      this.#release = () => releaseAttachment(access, service)
      return access
    })
  }

  /** Resolve the instance at boot and fail when `config/access_control.ts` is missing or invalid. */
  async boot(): Promise<void> {
    await this.app.container.make('access_control.manager')
  }

  /**
   * Release the database this provider attached, so the process can boot the application again
   * with the same `config/access_control.ts` module.
   */
  shutdown(): void {
    this.#release?.()
    this.#release = undefined
  }
}

declare module '@adonisjs/core/types' {
  export interface ContainerBindings {
    'access_control.manager': AccessControl
  }
}
