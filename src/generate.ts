import type { TextsConfig } from '@turystack/native-i18n/texts'

import type { NativeConfig } from './config.js'
import { staleFiles, writeFiles } from './files.js'
import { iconFiles, staleIcons, writeIcons } from './icons.js'
import { Problem } from './problem.js'
import type { Project } from './steps.js'
import { xcodeFiles } from './xcode-project.js'

function textsOf(config: NativeConfig): TextsConfig | undefined {
	return (
		config.texts && {
			...config.texts,
			languages: config.languages,
		}
	)
}

/** The files the config alone decides: the Xcode projects, the texts and the project's own. */
async function writtenFiles({
	config,
	root,
}: Project): Promise<Record<string, string>> {
	const texts = textsOf(config)
	const generated = texts
		? (await import('@turystack/native-i18n/texts')).textFiles(root, texts)
		: {}

	return {
		...xcodeFiles(config),
		...generated,
		...config.files?.(root),
	}
}

/** What a contract or a text file holds wrong is the person's to fix: no stack. */
async function explained<Value>(work: () => Promise<Value>): Promise<Value> {
	try {
		return await work()
	} catch (error) {
		const isKnown =
			error instanceof Error &&
			[
				'MoldaModelError',
				'TextsError',
			].includes(error.name)

		throw isKnown ? new Problem(error.message) : error
	}
}

/** Writes every generated file that changed, and answers which; the clients are always written again. */
export function generate(project: Project): Promise<{
	clientFiles: number
	written: string[]
}> {
	return explained(async () => {
		const { config, root } = project
		const written = [
			...writeFiles(root, await writtenFiles(project)),
			...(await writeIcons(root, await iconFiles(config, root))),
		]
		const clients = config.clients
			? await (await import('@turystack/native-molda')).generateAll(
					config.clients,
					{
						workingDirectory: root,
					},
				)
			: []

		return {
			clientFiles: clients.reduce(
				(total, { files }) => total + files.length,
				0,
			),
			written,
		}
	})
}

/** The generated files out of date, by their path from the root; writes nothing in the project. */
export function staleGenerated(project: Project): Promise<string[]> {
	return explained(async () => {
		const { config, root } = project
		const clients = config.clients
			? await (await import('@turystack/native-molda')).staleFiles(
					config.clients,
					{
						workingDirectory: root,
					},
				)
			: []

		return [
			...staleFiles(root, await writtenFiles(project)),
			...clients,
			...(await staleIcons(root, await iconFiles(config, root))),
		]
	})
}
