import { expect, it } from 'vitest'

import { CONFIG, target, temporaryRoot, write } from './__fixtures__/project.js'
import {
	androidTools,
	buildResult,
	buildSteps,
	exportOptions,
	type Project,
	reviewSteps,
	runSteps,
	testSteps,
} from './steps.js'

const PROJECT: Project = {
	config: CONFIG,
	root: '/project',
}

it('archives a release for the store and a debug build for this machine', () => {
	const release = buildSteps(PROJECT, target('ios', 'prd'), 'aab')

	expect(release.map(({ argumentList }) => argumentList[0])).toEqual([
		'archive',
		'-exportArchive',
	])
	expect(release[0]?.argumentList).toContain('Release')
	expect(buildSteps(PROJECT, target('ios'), 'aab')[0]?.argumentList).toContain(
		'Debug',
	)
	expect(buildResult(PROJECT, target('ios', 'prd'), 'aab')).toBe(
		'/project/apps/customer/build/ios/prd/CustomerApp.ipa',
	)
})

it('packs Android as aab or apk, wherever the project keeps its outputs', () => {
	const last = (environment: string, format: 'aab' | 'apk') =>
		buildSteps(
			PROJECT,
			target('android', environment),
			format,
		)[0]?.argumentList.at(-1)

	expect(last('stg', 'aab')).toBe(':customer:bundleRelease')
	expect(last('local', 'apk')).toBe(':customer:assembleDebug')
	expect(buildResult(PROJECT, target('android', 'prd'), 'apk')).toBe(
		'/project/apps/customer/android/build/outputs/apk/release/customer-release-unsigned.apk',
	)
	expect(
		buildResult(
			{
				...PROJECT,
				config: {
					...CONFIG,
					android: {
						folder: 'android',
						outputs: (app) => `android/build/${app}/outputs`,
					},
				},
			},
			target('android'),
			'aab',
		),
	).toBe(
		'/project/android/build/customer/outputs/bundle/debug/customer-debug.aab',
	)
})

it('leaves the iPhone’s file on the machine: nothing is sent to the store', () => {
	const release = exportOptions(PROJECT, target('ios', 'prd'))

	expect(release).toMatch(/<key>destination<\/key>\s*<string>export<\/string>/u)
	expect(release).toContain('app-store-connect')
	expect(release).toContain('ABCDE12345')
	expect(exportOptions(PROJECT, target('ios'))).toContain('debugging')
})

it('installs and opens the local app, on the device asked for', () => {
	expect(runSteps(PROJECT, target('ios')).at(-1)?.argumentList).toEqual([
		'simctl',
		'launch',
		'booted',
		'com.acme.customer.local',
	])
	expect(
		runSteps(PROJECT, target('ios'), 'SIMULATOR')[0]?.argumentList,
	).toContain('id=SIMULATOR')

	const [install, open] = runSteps(PROJECT, target('android'), 'emulator-5554')

	expect(install?.environment?.ANDROID_SERIAL).toBe('emulator-5554')
	expect(open?.argumentList).toEqual([
		'-s',
		'emulator-5554',
		'shell',
		'am',
		'start',
		'-n',
		'com.acme.customer.local/com.acme.customer.CustomerActivity',
	])
	expect(runSteps(PROJECT, target('android'))[1]?.argumentList[0]).toBe('shell')
})

it('runs the unit tests: on a simulator for iOS, with no device for Android', () => {
	const [ios] = testSteps(PROJECT, target('ios'), 'SIMULATOR')
	const [android] = testSteps(PROJECT, target('android'), 'emulator-5554')

	expect(ios?.argumentList[0]).toBe('test')
	expect(ios?.argumentList).toContain('id=SIMULATOR')
	expect(android?.argumentList).toEqual([
		'--console=plain',
		':customer:testDebugUnitTest',
	])
	expect(android?.environment?.ANDROID_SERIAL).toBeUndefined()
})

it('opens the reviewer only in a project that has it', () => {
	const root = temporaryRoot()

	expect(reviewSteps(root)).toEqual([])
	write(root, 'node_modules/@turystack/native-reviewer/dist/cli.js', '')
	expect(reviewSteps(root)).toHaveLength(1)
	expect(reviewSteps(root)[0]?.folder).toBe(root)
})

it('takes the shell’s Android tools over the machine’s', () => {
	const tools = {
		ANDROID_HOME: '/sdk',
		JAVA_HOME: '/java',
	}

	expect(androidTools(tools)).toEqual(tools)
	expect(androidTools({}).ANDROID_HOME).toMatch(/Library\/Android\/sdk$/u)
})
