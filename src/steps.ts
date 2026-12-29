import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import {
	appOf,
	identifierOf,
	LOCAL,
	type NativeConfig,
	type Target,
} from './config.js'

export const PACKAGE_FORMATS = [
	'aab',
	'apk',
] as const

export type PackageFormat = (typeof PACKAGE_FORMATS)[number]

/** The config and its folder: what every step is built from. */
export type Project = {
	config: NativeConfig
	root: string
}

export type Step = {
	argumentList: string[]
	environment?: Record<string, string>
	folder: string
	program: string
}

const HOMEBREW_JAVA =
	'/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home'

/** `local` is the debug build; every other environment, the one a store takes. */
export function isRelease(target: Target): boolean {
	return target.environment !== LOCAL
}

export function outputFolder(root: string, target: Target): string {
	return join(
		root,
		'apps',
		target.app,
		'build',
		target.platform,
		target.environment,
	)
}

export function androidTools(
	terminal: Record<string, string | undefined>,
): Record<string, string> {
	const java =
		terminal.JAVA_HOME ??
		(existsSync(HOMEBREW_JAVA) ? HOMEBREW_JAVA : undefined)

	return {
		ANDROID_HOME:
			terminal.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk'),
		...(java === undefined
			? {}
			: {
					JAVA_HOME: java,
				}),
	}
}

function gradle(
	{ config, root }: Project,
	tasks: string[],
	device?: string,
): Step {
	const tools = androidTools(process.env)

	return {
		argumentList: [
			'--console=plain',
			...tasks,
		],
		environment:
			device === undefined
				? tools
				: {
						...tools,
						ANDROID_SERIAL: device,
					},
		folder: join(root, config.android.folder),
		program: './gradlew',
	}
}

function xcodebuild(
	{ config, root }: Project,
	target: Target,
	action: string,
	destination: string,
	extra: string[] = [],
): Step {
	const { name } = appOf(config, target.app).ios

	return {
		argumentList: [
			action,
			'-project',
			join(root, 'apps', target.app, 'ios', `${name}.xcodeproj`),
			'-scheme',
			name,
			'-configuration',
			isRelease(target) ? 'Release' : 'Debug',
			'-destination',
			destination,
			'-derivedDataPath',
			join(outputFolder(root, target), 'derived-data'),
			...extra,
		],
		folder: root,
		program: 'xcodebuild',
	}
}

function androidPackage(target: Target, format: PackageFormat) {
	const variant = isRelease(target) ? 'Release' : 'Debug'
	const folder = variant.toLowerCase()
	// With no store key to sign with, Gradle writes "unsigned" in the name of a release apk.
	const signature = isRelease(target) ? '-unsigned' : ''

	return format === 'aab'
		? {
				file: `bundle/${folder}/${target.app}-${folder}.aab`,
				task: `bundle${variant}`,
			}
		: {
				file: `apk/${folder}/${target.app}-${folder}${signature}.apk`,
				task: `assemble${variant}`,
			}
}

/** The file a build leaves ready. */
export function buildResult(
	{ config, root }: Project,
	target: Target,
	format: PackageFormat,
): string {
	return target.platform === 'ios'
		? join(
				outputFolder(root, target),
				`${appOf(config, target.app).ios.name}.ipa`,
			)
		: join(
				root,
				config.android.outputs?.(target.app) ??
					`apps/${target.app}/android/build/outputs`,
				androidPackage(target, format).file,
			)
}

/** How Xcode packs it: a release for the store, `local` for the team's devices. Nothing is sent. */
export function exportOptions({ config }: Project, target: Target): string {
	const method = isRelease(target) ? 'app-store-connect' : 'debugging'

	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>destination</key>
	<string>export</string>
	<key>method</key>
	<string>${method}</string>
	<key>signingStyle</key>
	<string>automatic</string>
	<key>teamID</key>
	<string>${config.ios.team}</string>
</dict>
</plist>
`
}

export function exportOptionsFile(root: string, target: Target): string {
	return join(outputFolder(root, target), 'export-options.plist')
}

export function buildSteps(
	project: Project,
	target: Target,
	format: PackageFormat,
): Step[] {
	const { config, root } = project

	if (target.platform === 'android') {
		return [
			gradle(project, [
				`:${target.app}:${androidPackage(target, format).task}`,
			]),
		]
	}

	const output = outputFolder(root, target)
	const archive = join(
		output,
		`${appOf(config, target.app).ios.name}.xcarchive`,
	)

	return [
		xcodebuild(project, target, 'archive', 'generic/platform=iOS', [
			'-archivePath',
			archive,
			'-allowProvisioningUpdates',
		]),
		{
			argumentList: [
				'-exportArchive',
				'-archivePath',
				archive,
				'-exportPath',
				output,
				'-exportOptionsPlist',
				exportOptionsFile(root, target),
				'-allowProvisioningUpdates',
			],
			folder: root,
			program: 'xcodebuild',
		},
	]
}

export function runSteps(
	project: Project,
	target: Target,
	device?: string,
): Step[] {
	const { config, root } = project
	const app = appOf(config, target.app)
	const identifier = identifierOf(config, target)

	if (target.platform === 'android') {
		const bridge = join(
			androidTools(process.env).ANDROID_HOME ?? '',
			'platform-tools/adb',
		)
		const adb = (...argumentList: string[]): Step => ({
			argumentList:
				device === undefined
					? argumentList
					: [
							'-s',
							device,
							...argumentList,
						],
			folder: root,
			program: bridge,
		})

		return [
			gradle(
				project,
				[
					`:${target.app}:installDebug`,
				],
				device,
			),
			adb(
				'shell',
				'am',
				'start',
				'-n',
				`${identifier}/${app.android.activity}`,
			),
		]
	}

	const simulator = device ?? 'booted'
	const product = join(
		outputFolder(root, target),
		'derived-data/Build/Products/Debug-iphonesimulator',
		`${app.ios.name}.app`,
	)
	const simulatorControl = (...argumentList: string[]): Step => ({
		argumentList: [
			'simctl',
			...argumentList,
		],
		folder: root,
		program: 'xcrun',
	})

	return [
		xcodebuild(
			project,
			target,
			'build',
			device === undefined ? 'generic/platform=iOS Simulator' : `id=${device}`,
		),
		simulatorControl('install', simulator, product),
		simulatorControl('launch', simulator, identifier),
	]
}

/** native-reviewer's server, when the project has it: it stays open until somebody closes it. */
export function reviewSteps(root: string): Step[] {
	const command = join(
		root,
		'node_modules/@turystack/native-reviewer/dist/cli.js',
	)

	return existsSync(command)
		? [
				{
					argumentList: [
						command,
					],
					folder: root,
					program: process.execPath,
				},
			]
		: []
}

/** The unit tests. On iOS they run inside the app, on a simulator. */
export function testSteps(
	project: Project,
	target: Target,
	device?: string,
): Step[] {
	if (target.platform === 'ios') {
		return [
			xcodebuild(project, target, 'test', `id=${device}`, [
				'-enableCodeCoverage',
				'YES',
				'CODE_SIGN_IDENTITY=-',
			]),
		]
	}

	return [
		gradle(project, [
			`:${target.app}:testDebugUnitTest`,
		]),
	]
}
