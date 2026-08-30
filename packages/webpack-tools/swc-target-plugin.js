/**
 * Forces an explicit `jsc.target` onto the swc-loader rule that
 * `NxAppWebpackPlugin` installs.
 *
 * Why this exists: Nx builds the swc-loader rule with hardcoded inline options
 * and no `jsc.target` (see
 * `@nx/webpack/src/plugins/nx-webpack-plugin/lib/compiler-loaders.js`). SWC
 * defaults to **es5** when the target is unset, and because swc-loader was
 * given inline options it ignores the workspace `.swcrc` completely — so the
 * root `.swcrc` has no effect on application builds, whatever it says.
 *
 * The failure this causes is subtle: application code is downleveled to ES5
 * (`function Foo` + `_inherits`), while `libs/*` are prebuilt by tsc as real
 * ES2022 classes. An app class extending a lib class then throws at runtime —
 * "Class constructor X cannot be invoked without 'new'" — because `_inherits`
 * calls the parent without `new`. Typecheck, lint and unit tests all pass; only
 * booting the service reveals it.
 *
 * Passport strategies hit this first; `ListGoalsDto extends PaginationQueryDto`
 * hit it again. Setting the target here fixes the whole class of failure rather
 * than pushing each case back into a lib.
 */
class SwcTargetPlugin {
  /** @param {string} target An SWC/ES target, e.g. "es2022". */
  constructor(target = 'es2022') {
    this.target = target;
  }

  apply(compiler) {
    // Runs after NxAppWebpackPlugin has installed its rule, so the rule exists
    // by now. Listed after it in each app's `plugins` array.
    const rules = compiler.options.module?.rules ?? [];

    let patched = 0;
    for (const rule of rules) {
      if (!rule || typeof rule !== 'object') continue;

      const loader = rule.loader;
      const isSwc = typeof loader === 'string' && loader.includes('swc-loader');
      if (!isSwc) continue;

      rule.options = rule.options ?? {};
      rule.options.jsc = { ...rule.options.jsc, target: this.target };
      patched += 1;
    }

    if (patched === 0) {
      // Loud rather than silent: if Nx changes how the rule is built, the ES5
      // downlevel would return and only show up as a runtime crash.
      throw new Error(
        `[SwcTargetPlugin] Found no swc-loader rule to set jsc.target on. ` +
          `@nx/webpack may have changed how it builds the loader — verify the ` +
          `emitted bundle still contains "class X extends Y" and not "_inherits(".`,
      );
    }
  }
}

module.exports = { SwcTargetPlugin };
