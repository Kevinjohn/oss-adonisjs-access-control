// Diagnostics for `NODE_DEBUG=access-control:scope` (checklist PKG-34).
import { debuglog } from 'node:util'

/** Why a scope or user key was refused. Lines name the cause only, never ids or membership data. */
export const debugScope = debuglog('access-control:scope')
