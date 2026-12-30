/**
 * Only the tests change it: a provider on this very computer, without https,
 * would open the network of the server to whoever fills in the settings.
 */
export default { allowsLocalProvider: false }
