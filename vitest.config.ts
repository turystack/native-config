import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		coverage: {
			exclude: [
				'**/*.test.ts',
				'**/__fixtures__/**',
				'**/index.ts',
			],
			include: [
				'src/**/*.ts',
			],
			reportsDirectory: 'coverage',
			thresholds: {
				branches: 85,
				functions: 85,
				lines: 85,
				perFile: true,
				statements: 85,
			},
		},
		include: [
			'src/**/*.test.ts',
		],
	},
})
