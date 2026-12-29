import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The files that are missing or differ, by their path from `root`. */
export function staleFiles(
	root: string,
	files: Record<string, string>,
): string[] {
	return Object.entries(files)
		.filter(([path, content]) => {
			const file = join(root, path)

			return !existsSync(file) || readFileSync(file, 'utf8') !== content
		})
		.map(([path]) => path)
}

export function writeFile(
	root: string,
	path: string,
	content: string | Buffer,
): void {
	const file = join(root, path)

	mkdirSync(dirname(file), {
		recursive: true,
	})
	writeFileSync(file, content)
}

/** Writes only what changed, and answers which. */
export function writeFiles(
	root: string,
	files: Record<string, string>,
): string[] {
	const stale = new Set(staleFiles(root, files))

	for (const [path, content] of Object.entries(files)) {
		if (stale.has(path)) {
			writeFile(root, path, content)
		}
	}

	return [
		...stale,
	]
}
