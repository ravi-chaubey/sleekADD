// The command reference (spec section 28): each command, when to use it and what it does.
// The README, the end of setup and the team guide all use this one table.
const entry = (name, when, what) => Object.freeze({ command: `/sleekadd:${name}`, when, what });

export const COMMAND_REFERENCE = Object.freeze([
  entry('setup', 'You start a new project, or add sleekADD to one', 'Detects the project, asks questions in a fixed order, shows a preview, then writes the setup'),
  entry('manage', 'You want one session to run the whole plan', 'Runs the manager: gives ready tasks to agents, checks results, asks people when needed'),
  entry('plan', 'You have a goal and need tasks', 'Breaks the goal into milestones, tasks and QA cases for a person to confirm'),
  entry('build', 'A task is ready to build', 'Builds one task: tests first, then code, runs the app and the gate'),
  entry('verify', 'A task is built and needs review', 'Judges review the change and the test runner runs the real tests'),
  entry('release', 'Done work is ready to ship', 'Prepares release notes, checks and a rollback plan; never deploys without approval'),
  entry('board', 'You want to see the state of all work', 'Makes the shared board again and gives its link'),
  entry('daily', 'A new work day starts', "Proposes today's work for each person, for a lead to confirm"),
  entry('handoff', 'You stop work or pass it to someone', 'Saves the working state with fixed fields to the context branch'),
  entry('resume', 'You start a session or take over work', 'Loads the saved state and names the next step'),
  entry('learn', 'An agent or a person made a mistake or found something new', 'Records a lesson for all teams, or turns the mistake into a test or a rule'),
  entry('health', 'Something does not work as expected', 'Checks setup, hooks, branch, config and tools and names the fix for each failure'),
  entry('declutter', 'Sessions start slowly or context is too large', 'Finds files over budget and old context, shows a plan and removes old files only after a yes'),
  entry('adjust', 'An agent or a skill must change', 'Asks what you need to change, shows the new file as a diff and writes it only after a yes'),
]);
