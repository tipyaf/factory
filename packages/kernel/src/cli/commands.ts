import { boxCommand } from "./commands/box.ts";
import { checkCommand } from "./commands/check.ts";
import { cleanCommand } from "./commands/clean.ts";
import { contextCommand } from "./commands/context.ts";
import { designCommand } from "./commands/design.ts";
import { gateCommand } from "./commands/gate.ts";
import { inboxCommand, questionCommand } from "./commands/inbox.ts";
import { levelCommand } from "./commands/level.ts";
import { planCommand } from "./commands/plan.ts";
import { redCheckCommand } from "./commands/red-check.ts";
import { requestCommand } from "./commands/request.ts";
import { reviewCommand } from "./commands/review.ts";
import { runsCommand } from "./commands/runs.ts";
import { scheduleCommand } from "./commands/schedule.ts";
import { specCommand } from "./commands/spec-check.ts";
import { statusCommand } from "./commands/status.ts";
import { stateCommand } from "./commands/state.ts";
import { storyCommand } from "./commands/story.ts";
import { createRegistry, type Registry } from "./registry.ts";

/** The registry of every `fx` command. Later stories register their commands here. */
export function defaultRegistry(): Registry {
  const registry = createRegistry();
  registry.register(specCommand);
  registry.register(checkCommand);
  registry.register(gateCommand);
  registry.register(runsCommand);
  registry.register(storyCommand);
  registry.register(requestCommand);
  registry.register(stateCommand);
  registry.register(statusCommand);
  registry.register(levelCommand);
  registry.register(planCommand);
  registry.register(inboxCommand);
  registry.register(questionCommand);
  registry.register(contextCommand);
  registry.register(designCommand);
  registry.register(scheduleCommand);
  registry.register(boxCommand);
  registry.register(redCheckCommand);
  registry.register(reviewCommand);
  registry.register(cleanCommand);
  return registry;
}
