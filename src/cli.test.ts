import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { temporaryRoot, write } from './__fixtures__/project.js'

let printed: string[]
let refused: unknown[]

beforeEach(() => {
	printed = []
	refused = []
	vi.resetModules()
	vi.spyOn(console, 'log').mockImplementation((line) => printed.push(line))
	vi.spyOn(console, 'error').mockImplementation((line) => refused.push(line))
})

afterEach(() => vi.restoreAllMocks())

/** Runs the command in this process, and answers the code it exits with. */
async function native(root: string, ...argumentList: string[]) {
	const exit = vi
		.spyOn(process, 'exit')
		.mockImplementation((() => undefined) as never)

	vi.spyOn(process, 'cwd').mockReturnValue(root)
	vi.spyOn(process, 'argv', 'get').mockReturnValue([
		'node',
		'native-config',
		...argumentList,
	])
	await import('./cli.js')

	return exit.mock.calls[0]?.[0] ?? 0
}

it('prints the usage when it is asked for', async () => {
	expect(await native(temporaryRoot(), '--help')).toBe(0)
	expect(printed[0]).toContain('Usage: native-config <command>')
})

it('exits 1 with what to do, and no stack', async () => {
	expect(await native(temporaryRoot(), 'check')).toBe(1)
	expect(refused).toEqual([
		expect.stringMatching(/^✗ There is no .*native\.config\.ts: create it/u),
	])
})

it('shows the usage with an option it does not know', async () => {
	expect(await native(temporaryRoot(), 'check', '--stage', 'prd')).toBe(1)
	expect(refused[0]).toMatch(/--stage[\s\S]*Usage: native-config/u)
})

it('keeps the stack of what nobody expected', async () => {
	const root = temporaryRoot()

	write(root, 'native.config.ts', "throw new RangeError('broken config')\n")
	expect(await native(root, 'check')).toBe(1)
	expect(refused[0]).toBeInstanceOf(RangeError)
})
