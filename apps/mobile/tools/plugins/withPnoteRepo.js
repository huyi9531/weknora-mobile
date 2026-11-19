const { withProjectBuildGradle } = require('@expo/config-plugins');

/**
 * The PNote AAR is served from a small local Maven repository inside the
 * local Expo module. A library module's own repositories are not used when
 * the app resolves that module's transitive dependencies, so make the repo
 * visible to every project in the generated Android build.
 */
module.exports = function withPnoteRepo(config) {
  return withProjectBuildGradle(config, (config) => {
    const marker = 'maven { url = uri("${rootProject.projectDir}/../modules/pnote/android/libs") }';
    if (!config.modResults.contents.includes(marker)) {
      config.modResults.contents = config.modResults.contents.replace(
        /allprojects\s*\{\s*repositories\s*\{/,
        `allprojects {\n  repositories {\n    ${marker}`,
      );
    }
    return config;
  });
};
