import { SleekError } from '../lib/errors.mjs';
import { loadPlan, setTaskState, saveTask } from '../lib/plan.mjs';
import { loadManager, nextTasks, promotable, allRunning } from '../lib/manager.mjs';
import { contextFrom, need, maybe, configOrNull, rebuildBoard } from './_common.mjs';
import { positiveInt } from './_manager.mjs';

const promoteCommand = (id, by) => `sleekadd task set-state ${id} --state ready --by ${by || '<name>'}`;

export function run({ flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const teamFlag = need(flags, 'team');
  const team = teamFlag === 'all' ? undefined : teamFlag;
  const limit = positiveInt(flags, 'limit');
  const by = maybe(flags, 'by');
  if (flags.promote !== undefined && flags.promote !== true) throw new SleekError('--promote takes no value; give the name with --by <name>');
  if (flags.promote && !by) throw new SleekError('--promote needs the name of the person or agent who promotes (--by <name>)');

  let plan = loadPlan(dir);
  const promoted = [];
  if (flags.promote) {
    for (const id of promotable(plan, config, { team }).promote) {
      const task = plan.tasks.find((t) => t.id === id);
      saveTask(dir, setTaskState(task, 'ready', { by, plan, config }));
      promoted.push(id);
    }
    if (promoted.length) {
      plan = loadPlan(dir);
      rebuildBoard(dir, config);
    }
  }
  const p = promotable(plan, config, { team });
  const running = team ? (loadManager(dir, team)?.running ?? []) : allRunning(dir);
  const r = nextTasks(plan, running, limit, config, { team });
  const result = {
    tasks: r.tasks,
    skipped: [...r.skipped, ...p.notReady],
    promote: p.promote.map((id) => ({ id, command: promoteCommand(id, by) })),
    promoted,
  };
  if (flags.json) { out(JSON.stringify(result, null, 2)); return 0; }
  if (promoted.length) out(`Promoted to ready: ${promoted.join(', ')}`);
  out(result.tasks.length ? `Start: ${result.tasks.join(', ')}` : 'No task can start now.');
  for (const s of result.skipped) out(`- ${s.id}: ${s.reason}`);
  if (result.promote.length) {
    out('Ready to promote:');
    for (const x of result.promote) out(`- ${x.id}: ${x.command}`);
  }
  return 0;
}
