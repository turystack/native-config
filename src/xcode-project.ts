import type { AppConfig, NativeConfig, SwiftPackages } from './config.js'

type BuildSettings = Record<string, string>

type PackageProduct = {
	buildFile: string
	name: string
	packageReference: string
	product: string
}

const CONFIGURATIONS = [
	'Debug',
	'Release',
] as const

const CONFIGURATION_SETTINGS: Record<
	(typeof CONFIGURATIONS)[number],
	BuildSettings
> = {
	Debug: {
		DEBUG_INFORMATION_FORMAT: 'dwarf',
		ENABLE_TESTABILITY: 'YES',
		GCC_OPTIMIZATION_LEVEL: '0',
		ONLY_ACTIVE_ARCH: 'YES',
		SWIFT_ACTIVE_COMPILATION_CONDITIONS: '"DEBUG $(inherited)"',
		SWIFT_OPTIMIZATION_LEVEL: '"-Onone"',
	},
	Release: {
		DEBUG_INFORMATION_FORMAT: '"dwarf-with-dsym"',
		ENABLE_NS_ASSERTIONS: 'NO',
		SWIFT_COMPILATION_MODE: 'wholemodule',
		VALIDATE_PRODUCT: 'YES',
	},
}

const PROJECT_SETTINGS: BuildSettings = {
	CLANG_ENABLE_MODULES: 'YES',
	CLANG_ENABLE_OBJC_ARC: 'YES',
	ENABLE_USER_SCRIPT_SANDBOXING: 'YES',
	LOCALIZATION_PREFERS_STRING_CATALOGS: 'YES',
	SDKROOT: 'iphoneos',
	SWIFT_VERSION: '6.0',
}

const PROJECT = 0x1
const MAIN_GROUP = 0x2
const PRODUCTS_GROUP = 0x3
const ENVIRONMENT_FILE = 0x4
const APP_TARGET = 0x10
const UNIT_TESTS_TARGET = 0x12

function identifier(value: number): string {
	return value.toString(16).toUpperCase().padStart(24, '0')
}

/** The packages an app links: every app's, then its own, a package of both once. */
function packagesOf(config: NativeConfig, app: AppConfig): SwiftPackages {
	const packages: SwiftPackages = {}

	for (const [folder, products] of [
		...Object.entries(config.ios.packages),
		...Object.entries(app.ios.packages ?? {}),
	]) {
		packages[folder] = [
			...new Set([
				...(packages[folder] ?? []),
				...products,
			]),
		]
	}

	return packages
}

/** A value of the project file: quoted unless it is a plain word. */
function quoted(value: string): string {
	return /^[\w./]+$/u.test(value)
		? value
		: `"${value.replaceAll(/["\\]/gu, '\\$&')}"`
}

function sortedSettings(settings: BuildSettings): string {
	return Object.entries(settings)
		.sort(([left], [right]) => (left < right ? -1 : 1))
		.map(([name, value]) => `\t\t\t\t${name} = ${value};\n`)
		.join('')
}

function configurations(
	first: number,
	settings: BuildSettings,
	options: {
		hasEnvironment?: boolean
		isProject?: boolean
	} = {},
): string {
	const environment = options.hasEnvironment
		? `\t\t\tbaseConfigurationReference = ${identifier(ENVIRONMENT_FILE)};\n`
		: ''

	return CONFIGURATIONS.map((name, index) => {
		const body = sortedSettings({
			...settings,
			...(options.isProject ? CONFIGURATION_SETTINGS[name] : {}),
		})

		return `\t\t${identifier(first + index)} /* ${name} */ = {\n\t\t\tisa = XCBuildConfiguration;\n${environment}\t\t\tbuildSettings = {\n${body}\t\t\t};\n\t\t\tname = ${name};\n\t\t};\n`
	}).join('')
}

function appSettings(config: NativeConfig, app: AppConfig): BuildSettings {
	const { name } = app.ios

	return {
		ASSETCATALOG_COMPILER_APPICON_NAME: 'AppIcon',
		CODE_SIGN_ENTITLEMENTS: `${name}.entitlements`,
		CODE_SIGN_STYLE: 'Automatic',
		CURRENT_PROJECT_VERSION: `"$(${config.settingsPrefix}_BUILD_NUMBER)"`,
		DEVELOPMENT_TEAM: config.ios.team,
		GENERATE_INFOPLIST_FILE: 'YES',
		INFOPLIST_FILE: `"${name}-Info.plist"`,
		INFOPLIST_KEY_CFBundleDisplayName: `"${app.displayName.replaceAll(/["\\]/gu, '\\$&')}"`,
		INFOPLIST_KEY_UIApplicationSceneManifest_Generation: 'YES',
		INFOPLIST_KEY_UISupportedInterfaceOrientations:
			'UIInterfaceOrientationPortrait',
		LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks"',
		MARKETING_VERSION: config.version,
		OTHER_LDFLAGS: '"$(inherited) -ObjC"',
		PRODUCT_BUNDLE_IDENTIFIER: `"${app.identifier}$(${config.settingsPrefix}_BUNDLE_SUFFIX)"`,
		PRODUCT_NAME: '"$(TARGET_NAME)"',
		TARGETED_DEVICE_FAMILY: '"1"',
	}
}

function testSettings(config: NativeConfig, app: AppConfig): BuildSettings {
	return {
		CODE_SIGN_STYLE: 'Automatic',
		DEVELOPMENT_TEAM: config.ios.team,
		GENERATE_INFOPLIST_FILE: 'YES',
		PRODUCT_BUNDLE_IDENTIFIER: quoted(`${app.identifier}.tests`),
		PRODUCT_NAME: '"$(TARGET_NAME)"',
		TARGETED_DEVICE_FAMILY: '"1"',
	}
}

function target(options: {
	configurationList: number
	dependency?: number
	frameworks: number
	id: number
	name: string
	product: number
	productType: string
	products?: PackageProduct[]
	resources: number
	sourceFolder: number
	sources: number
}): string {
	const phases = [
		options.sources,
		options.frameworks,
		options.resources,
	]
		.map(identifier)
		.join(', ')
	const dependencies =
		options.dependency === undefined
			? '()'
			: `(${identifier(options.dependency)}, )`
	const products =
		options.products === undefined
			? ''
			: `\t\t\tpackageProductDependencies = (${options.products.map(({ product }) => product).join(', ')}, );\n`

	return `\t\t${identifier(options.id)} /* ${options.name} */ = {
\t\t\tisa = PBXNativeTarget;
\t\t\tbuildConfigurationList = ${identifier(options.configurationList)};
\t\t\tbuildPhases = (${phases}, );
\t\t\tbuildRules = ();
\t\t\tdependencies = ${dependencies};
\t\t\tfileSystemSynchronizedGroups = (${identifier(options.sourceFolder)}, );
\t\t\tname = ${options.name};
${products}\t\t\tproductName = ${options.name};
\t\t\tproductReference = ${identifier(options.product)};
\t\t\tproductType = "${options.productType}";
\t\t};
`
}

function phase(kind: string, value: number, files = '()'): string {
	return `\t\t${identifier(value)} /* ${kind} */ = {isa = PBX${kind}BuildPhase; buildActionMask = 2147483647; files = ${files}; runOnlyForDeploymentPostprocessing = 0; };\n`
}

function targetDependency(dependency: number, proxy: number, name: string) {
	return `\t\t${identifier(proxy)} /* PBXContainerItemProxy */ = {isa = PBXContainerItemProxy; containerPortal = ${identifier(PROJECT)}; proxyType = 1; remoteGlobalIDString = ${identifier(APP_TARGET)}; remoteInfo = ${name}; };
\t\t${identifier(dependency)} /* PBXTargetDependency */ = {isa = PBXTargetDependency; target = ${identifier(APP_TARGET)}; targetProxy = ${identifier(proxy)}; };
`
}

function productReference(value: number, file: string, type: string): string {
	return `\t\t${identifier(value)} /* ${file} */ = {isa = PBXFileReference; explicitFileType = ${type}; includeInIndex = 0; path = ${file}; sourceTree = BUILT_PRODUCTS_DIR; };\n`
}

// A synchronized folder: a new file enters the project on its own.
function sourceFolder(value: number, folder: string): string {
	return `\t\t${identifier(value)} /* ${folder} */ = {isa = PBXFileSystemSynchronizedRootGroup; path = ${folder}; sourceTree = "<group>"; };\n`
}

function configurationList(value: number, first: number): string {
	return `\t\t${identifier(value)} = {isa = XCConfigurationList; buildConfigurations = (${identifier(first)}, ${identifier(first + 1)}, ); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; };\n`
}

export function xcodeProject(config: NativeConfig, app: AppConfig): string {
	const { name } = app.ios
	const [language = 'en'] = config.languages
	const packages = Object.entries(packagesOf(config, app)).map(
		([folder, names], index) => ({
			names,
			path: `../../../${folder}`,
			reference: identifier(0x500 + index),
		}),
	)
	const products = packages
		.flatMap(({ names, reference }) =>
			names.map((productName) => ({
				name: productName,
				reference,
			})),
		)
		.map(
			(product, index): PackageProduct => ({
				buildFile: identifier(0x700 + index),
				name: product.name,
				packageReference: product.reference,
				product: identifier(0x600 + index),
			}),
		)
	const group = (values: number[]) =>
		`(${values.map((value) => `${identifier(value)}, `).join('')})`

	return `// !$*UTF8*$!
{
\tarchiveVersion = 1;
\tclasses = {
\t};
\tobjectVersion = 77;
\tobjects = {
${products.map((product) => `\t\t${product.buildFile} /* ${product.name} in Frameworks */ = {isa = PBXBuildFile; productRef = ${product.product} /* ${product.name} */; };\n`).join('')}\
${targetDependency(0x123, 0x122, name)}\
\t\t${identifier(ENVIRONMENT_FILE)} /* Environment.xcconfig */ = {isa = PBXFileReference; lastKnownFileType = text.xcconfig; path = Environment.xcconfig; sourceTree = "<group>"; };
${productReference(0x20, `${name}.app`, 'wrapper.application')}\
${productReference(0x22, `${name}Tests.xctest`, 'wrapper.cfbundle')}\
${sourceFolder(0x30, name)}${sourceFolder(0x32, `${name}Tests`)}\
${phase('Sources', 0x50)}\
${phase('Frameworks', 0x51, `(${products.map(({ buildFile }) => buildFile).join(', ')}, )`)}\
${phase('Resources', 0x52)}\
${phase('Sources', 0x56)}${phase('Frameworks', 0x57)}${phase('Resources', 0x58)}\
\t\t${identifier(MAIN_GROUP)} = {isa = PBXGroup; children = ${group([
		0x30,
		0x32,
		ENVIRONMENT_FILE,
		PRODUCTS_GROUP,
	])}; sourceTree = "<group>"; };
\t\t${identifier(PRODUCTS_GROUP)} /* Products */ = {isa = PBXGroup; children = ${group(
		[
			0x20,
			0x22,
		],
	)}; name = Products; sourceTree = "<group>"; };
${target({
	configurationList: 0x61,
	frameworks: 0x51,
	id: APP_TARGET,
	name,
	product: 0x20,
	products,
	productType: 'com.apple.product-type.application',
	resources: 0x52,
	sourceFolder: 0x30,
	sources: 0x50,
})}\
${target({
	configurationList: 0x63,
	dependency: 0x123,
	frameworks: 0x57,
	id: UNIT_TESTS_TARGET,
	name: `${name}Tests`,
	product: 0x22,
	productType: 'com.apple.product-type.bundle.unit-test',
	resources: 0x58,
	sourceFolder: 0x32,
	sources: 0x56,
})}\
\t\t${identifier(PROJECT)} /* Project object */ = {
\t\t\tisa = PBXProject;
\t\t\tattributes = {BuildIndependentTargetsInParallel = 1; LastSwiftUpdateCheck = 2600; LastUpgradeCheck = 2600; TargetAttributes = {${identifier(UNIT_TESTS_TARGET)} = {TestTargetID = ${identifier(APP_TARGET)}; }; }; };
\t\t\tbuildConfigurationList = ${identifier(0x60)};
\t\t\tdevelopmentRegion = ${quoted(language)};
\t\t\thasScannedForEncodings = 0;
\t\t\tknownRegions = (${config.languages.map((each) => `${quoted(each)}, `).join('')}Base, );
\t\t\tmainGroup = ${identifier(MAIN_GROUP)};
\t\t\tminimizedProjectReferenceProxies = 1;
\t\t\tpackageReferences = (${packages.map(({ reference }) => reference).join(', ')}, );
\t\t\tpreferredProjectObjectVersion = 77;
\t\t\tproductRefGroup = ${identifier(PRODUCTS_GROUP)};
\t\t\tprojectDirPath = "";
\t\t\tprojectRoot = "";
\t\t\ttargets = ${group([
		APP_TARGET,
		UNIT_TESTS_TARGET,
	])};
\t\t};
${configurations(
	0x70,
	{
		...PROJECT_SETTINGS,
		IPHONEOS_DEPLOYMENT_TARGET: config.ios.deploymentTarget ?? '18.0',
	},
	{
		isProject: true,
	},
)}\
${configurations(0x72, appSettings(config, app), {
	hasEnvironment: true,
})}\
${configurations(0x76, {
	...testSettings(config, app),
	BUNDLE_LOADER: '"$(TEST_HOST)"',
	// The unit tests run inside the app: they see its rules with @testable import.
	TEST_HOST: `"$(BUILT_PRODUCTS_DIR)/${name}.app/${name}"`,
})}\
${configurationList(0x60, 0x70)}${configurationList(0x61, 0x72)}${configurationList(0x63, 0x76)}\
${packages.map(({ path, reference }) => `\t\t${reference} /* XCLocalSwiftPackageReference "${path}" */ = {isa = XCLocalSwiftPackageReference; relativePath = "${path}"; };\n`).join('')}\
${products.map((product) => `\t\t${product.product} /* ${product.name} */ = {isa = XCSwiftPackageProductDependency; package = ${product.packageReference}; productName = ${product.name}; };\n`).join('')}\
\t};
\trootObject = ${identifier(PROJECT)} /* Project object */;
}
`
}

export function xcodeScheme(app: AppConfig): string {
	const { name } = app.ios
	const reference = (value: number, product: string) =>
		`<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="${identifier(value)}" BuildableName="${product}" BlueprintName="${product.split('.')[0]}" ReferencedContainer="container:${name}.xcodeproj"/>`
	const application = reference(APP_TARGET, `${name}.app`)

	return `<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="2600" version="1.7">
  <BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES">${application}</BuildActionEntry></BuildActionEntries></BuildAction>
  <TestAction buildConfiguration="Debug" preferredScreenCaptureFormat="screenshots" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES"><Testables><TestableReference skipped="NO">${reference(UNIT_TESTS_TARGET, `${name}Tests.xctest`)}</TestableReference></Testables></TestAction>
  <LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle="0" allowLocationSimulation="YES"><BuildableProductRunnable runnableDebuggingMode="0">${application}</BuildableProductRunnable></LaunchAction>
  <ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES"><BuildableProductRunnable runnableDebuggingMode="0">${application}</BuildableProductRunnable></ProfileAction>
  <ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/>
</Scheme>
`
}

/** The files of each app's Xcode project, by their path from the root. */
export function xcodeFiles(config: NativeConfig): Record<string, string> {
	return Object.fromEntries(
		Object.entries(config.apps).flatMap(([folder, app]) => {
			const project = `apps/${folder}/ios/${app.ios.name}.xcodeproj`

			return [
				[
					`${project}/project.pbxproj`,
					xcodeProject(config, app),
				],
				[
					`${project}/xcshareddata/xcschemes/${app.ios.name}.xcscheme`,
					xcodeScheme(app),
				],
			]
		}),
	)
}
