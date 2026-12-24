/**
 * Rules of this project that oxlint does not have
 */

const LAZY = /^#(controllers|listeners)\//

/**
 * A controller imported at the top of a file is loaded at startup, and is not
 * reloaded during development
 */
const lazyControllers = {
  create: (context) => ({
    ImportDeclaration(node) {
      if (node.importKind !== 'type' && LAZY.test(node.source.value)) {
        context.report({ node, message: 'Load it on demand: () => import(…)' })
      }
    },
  }),
}

export default { meta: { name: 'gadia' }, rules: { 'lazy-controllers': lazyControllers } }
