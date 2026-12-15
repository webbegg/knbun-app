import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { Layer } from 'effect'
import { SandboxCheck } from '../domain/ports'

/** What the Agent SDK's sandbox needs on Linux (M6 L3 (d)). */
export const SANDBOX_PROGRAMS = ['bwrap', 'socat'] as const

const executable = (path: string) => access(path, constants.X_OK).then(() => true, () => false)

/** Whether each program is an executable on `path` (a `PATH` value). */
export async function missingPrograms(path: string, programs: readonly string[] = SANDBOX_PROGRAMS): Promise<string[]> {
  const dirs = path.split(delimiter).filter(Boolean)
  const missing: string[] = []
  for (const program of programs) {
    let found = false
    for (const dir of dirs) {
      if (await executable(join(dir, program))) {
        found = true
        break
      }
    }
    if (!found) missing.push(program)
  }
  return missing
}

/** The live check, on the `PATH` a run gets (knbun's own). */
export const sandboxCheckLayer = (env: NodeJS.ProcessEnv = process.env) => Layer.succeed(SandboxCheck, SandboxCheck.of({
  check: async () => {
    if (process.platform !== 'linux') {
      return { ok: false, reason: 'Coding sessions need Linux, where commands run inside bubblewrap' }
    }
    const missing = await missingPrograms(env.PATH ?? '')
    return missing.length === 0
      ? { ok: true }
      : { ok: false, reason: `Coding sessions run commands in a sandbox, which needs ${missing.join(' and ')} on this server; install ${missing.length === 1 ? 'it' : 'them'} first` }
  }
}))
