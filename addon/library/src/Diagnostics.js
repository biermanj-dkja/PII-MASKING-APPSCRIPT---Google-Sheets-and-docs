/**
 * TEST BUILD ONLY. build.js leaves this file out of the production library.
 * It answers one question: does this library's lock make the two add-ons take turns?
 */
function diagnosticMethods_() {
  return {
    lockTestReset: function () {
      return withLock_(function () {
        PropertiesService.getScriptProperties().setProperties({ 'probe.count': '0', 'probe.log': '[]' });
        return { count: 0 };
      });
    },
    /**
     * Adds 1 to a shared counter, slowly. Without a working lock, two add-ons running this at the
     * same time overwrite each other and the total comes out too low.
     */
    lockTestStep: function (args, context) {
      return withLock_(function () {
        var props = PropertiesService.getScriptProperties();
        var start = Date.now();
        var count = Number(props.getProperty('probe.count') || '0');
        Utilities.sleep(400);
        props.setProperty('probe.count', String(count + 1));
        var log = JSON.parse(props.getProperty('probe.log') || '[]');
        log.push([context.kind === 'docs' ? 'D' : 'S', start, Date.now()]);
        props.setProperty('probe.log', JSON.stringify(log.slice(-150)));
        return { count: count + 1 };
      });
    },
    lockTestResult: function () {
      var props = PropertiesService.getScriptProperties();
      var log = JSON.parse(props.getProperty('probe.log') || '[]').sort(function (a, b) { return a[1] - b[1]; });
      var overlaps = 0, switches = 0;
      for (var i = 1; i < log.length; i++) {
        if (log[i][1] < log[i - 1][2]) overlaps++;
        if (log[i][0] !== log[i - 1][0]) switches++;
      }
      return {
        count: Number(props.getProperty('probe.count') || '0'),
        fromSheets: log.filter(function (x) { return x[0] === 'S'; }).length,
        fromDocs: log.filter(function (x) { return x[0] === 'D'; }).length,
        overlaps: overlaps, switches: switches
      };
    }
  };
}
