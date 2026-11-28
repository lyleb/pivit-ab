// In-process Signals maintenance. Railway runs one web service, so a timer
// inside the process is enough. It rebuilds finished London days from the
// raw table (idempotent) and then deletes raw rows older than the retention
// window. The timer is not started under NODE_ENV=test.

const { runSignalsMaintenance } = require('./signals-rollup');
const { nextLondonRun, londonParts } = require('./clock');

const RUN_HOUR = 1;

function startSignalsScheduler() {
  if (process.env.NODE_ENV === 'test') return { stop() {} };
  let timer = null;
  let stopped = false;

  function arm(waitMs, fn) {
    if (stopped) return;
    timer = setTimeout(fn, waitMs);
    if (timer.unref) timer.unref();
  }

  async function run(now) {
    try {
      const result = await runSignalsMaintenance(now);
      const days = result.rolled.days.length;
      console.log(
        `Signals roll-up through ${result.rolled.through}: ${days} day(s), pruned ${result.pruned.pruned} raw page view(s).`
      );
    } catch (err) {
      console.error('Signals roll-up failed:', err);
    }
  }

  function scheduleNext(from) {
    const next = nextLondonRun(from || new Date(), RUN_HOUR);
    const wait = Math.max(1000, next.getTime() - Date.now());
    arm(wait, async () => {
      await run(new Date());
      scheduleNext(new Date());
    });
  }

  arm(1500, async () => {
    const now = new Date();
    if (londonParts(now).hour >= RUN_HOUR) await run(now);
    scheduleNext(new Date());
  });

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

module.exports = { startSignalsScheduler, RUN_HOUR };
