import { test } from '@japa/runner'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { AccessControl, defineAccessControl } from '../index.ts'
import { bootTestApp } from './helpers/app.ts'
import { createKitRunner } from '../src/kit_transaction.ts'
import { rejects } from 'node:assert/strict'
import { InvalidArgumentsException, RuntimeException } from '@adonisjs/core/exceptions'

test.group('provider and service (spec 1.7, 5)', () => {
  test('binds the configured AccessControl with the database attached, under the dotted name', async ({
    assert,
  }) => {
    const booted = await bootTestApp()
    try {
      const access = await booted.app.container.make('access_control.manager')
      assert.instanceOf(access, AccessControl)
      assert.strictEqual(booted.app.config.get('access_control'), access)
      const scope = await booted.db
        .table(booted.names.scope)
        .returning('id')
        .insert({ name: 'team' })
      const user = await booted.db
        .table(booted.names.users)
        .returning('id')
        .insert({ name: 'owner' })
      const scopeId = Number(typeof scope[0] === 'object' ? scope[0].id : scope[0])
      const userId = Number(typeof user[0] === 'object' ? user[0].id : user[0])
      const first = await access.memberships.createFirstMember({ scopeId, userId })
      assert.equal(first.role, 'owner')
      assert.deepInclude(await access.memberships.find(scopeId, userId), { role: 'owner' })
    } finally {
      await booted.close()
    }
  })

  test('services/main resolves the same instance after boot', async ({ assert }) => {
    const booted = await bootTestApp()
    try {
      const { default: service } = await import('../services/main.js')
      assert.strictEqual(service, await booted.app.container.make('access_control.manager'))
    } finally {
      await booted.close()
    }
  })

  test('boot fails early when the config is not a defineConfig result', async () => {
    await rejects(
      bootTestApp({ accessControl: { roles: ['viewer'] } }),
      (error: unknown) =>
        error instanceof InvalidArgumentsException && error.message.includes('defineConfig()')
    )
  })

  test('without the provider the config stays detached', async ({ assert }) => {
    const config = defineAccessControl({
      roles: ['viewer'],
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      permissions: {
        members: { list: 'viewer', manage: 'viewer' },
        invitations: { manage: 'viewer' },
      },
    })
    const booted = await bootTestApp({ accessControl: config, withProvider: false })
    try {
      assert.throws(() => config.memberships, RuntimeException, /attach/)
    } finally {
      await booted.close()
    }
  })

  test('boot refuses a missing config with the service diagnostic', async () => {
    await rejects(
      bootTestApp({ accessControl: undefined }).then((fixture) => fixture.close()),
      (error: unknown) =>
        error instanceof InvalidArgumentsException &&
        error.message ===
          'access-control: config/access_control.ts must export the result of defineConfig()'
    )
  })

  test('a second attachment throws and keeps the original membership service', async ({
    assert,
  }) => {
    const booted = await bootTestApp()
    try {
      const access = await booted.app.container.make('access_control.manager')
      const original = access.memberships
      assert.throws(
        () => access.attach(booted.db, createKitRunner(booted.db)),
        RuntimeException,
        /already attached/
      )
      assert.strictEqual(access.memberships, original)
      assert.strictEqual(await booted.app.container.make('access_control.manager'), access)
    } finally {
      await booted.close()
    }
  })

  test('services/main resolves missing config through the registered binding', () => {
    execFileSync(process.execPath, [
      '--import=@poppinss/ts-exec',
      fileURLToPath(new URL('./helpers/service_lifecycle.ts', import.meta.url)),
      'missing-config',
    ])
  })

  test('services/main rejects a pre-creation import explicitly, even after later boot', () => {
    execFileSync(process.execPath, [
      '--import=@poppinss/ts-exec',
      fileURLToPath(new URL('./helpers/service_lifecycle.ts', import.meta.url)),
      'pre-app',
    ])
  })

  test('services/main registers its boot callback when imported after creation but before boot', () => {
    execFileSync(process.execPath, [
      '--import=@poppinss/ts-exec',
      fileURLToPath(new URL('./helpers/service_lifecycle.ts', import.meta.url)),
      'pre-boot',
    ])
  })
})
