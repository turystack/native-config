/** A request the command refuses: the message says what to do, and no stack is shown. */
export class Problem extends Error {
	override name = 'Problem'
}
