const { withGradleProperties } = require('@expo/config-plugins');

/**
 * Keep the generated Gradle project fast by default. These are build-time
 * properties only; they do not change runtime behavior.
 */
module.exports = function withBuildPerf(config) {
  return withGradleProperties(config, (gradleConfig) => {
    const props = gradleConfig.modResults;
    const set = (key, value) => {
      const existing = props.find((item) => item.type === 'property' && item.key === key);
      if (existing) {
        existing.value = value;
      } else {
        props.push({ type: 'property', key, value });
      }
    };

    // The React Native C++ build needs more than the 2 GB template default.
    set('org.gradle.jvmargs', '-Xmx4096m -XX:MaxMetaspaceSize=1024m');
    // Reuse outputs across clean/prebuild cycles and make incremental builds
    // watch the filesystem instead of polling it.
    set('org.gradle.caching', 'true');
    set('org.gradle.vfs.watch', 'true');
    set('kotlin.incremental', 'true');
    set('ksp.incremental', 'true');
    // PNG crunching is not worth the release packaging time for this app.
    set('android.enablePngCrunchInReleaseBuilds', 'false');

    return gradleConfig;
  });
};
