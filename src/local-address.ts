import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os'

import { Problem } from './problem.js'

type Interfaces = NodeJS.Dict<NetworkInterfaceInfo[]>

export const ADDRESS_VARIABLE = 'MOBILE_HOST_ADDRESS'

const LOOPBACK = /^(?:(?:.+\.)?localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1?\])$/u
// Wi-Fi and cable on macOS. A VPN and a container's bridge have other names, and no phone reaches them.
const NETWORK_CARD = /^en\d+$/u

/** An address only this machine understands: on a device, `localhost` is the device. */
export function isThisMachine(address: string): boolean {
	return LOOPBACK.test(URL.parse(address)?.hostname ?? '')
}

export function addressOf(
	interfaces: Interfaces,
	routed: string,
	forced?: string,
): string {
	const cards = Object.entries(interfaces).flatMap(([name, addresses = []]) =>
		addresses
			.filter(({ family }) => family === 'IPv4')
			.map(({ address }) => ({
				address,
				name,
			})),
	)

	if (forced) {
		if (cards.some(({ address }) => address === forced)) {
			return forced
		}

		throw new Problem(
			`${ADDRESS_VARIABLE} is not an address of this machine: use ${cards.map(({ address }) => address).join(' or ')}.`,
		)
	}

	const candidates = cards.filter(({ name }) => NETWORK_CARD.test(name))
	const found =
		candidates.find(({ address }) => address === routed) ?? candidates[0]

	if (found === undefined) {
		throw new Problem(
			`This machine is on no network: connect it, or set its address in ${ADDRESS_VARIABLE}.`,
		)
	}

	return found.address
}

/** The address this machine leaves by. Connecting a UDP socket only asks for the route: nothing is sent. */
async function routedAddress(): Promise<string> {
	const socket = createSocket('udp4')

	try {
		socket.connect(9, '192.0.2.1')
		await once(socket, 'connect')

		return socket.address().address
	} catch {
		// With no way out there may still be a local network.
		return ''
	} finally {
		socket.close()
	}
}

export async function machineAddress(
	forced: string | undefined,
): Promise<string> {
	return addressOf(networkInterfaces(), await routedAddress(), forced?.trim())
}
