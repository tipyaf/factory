import { expect, it } from "vitest";
import { HOLDER_COMMAND, holdTurn, says, waitingLine, withTurnHome } from "../../support/machine-turn.ts";
import { age, childrenNow, GATES, landOnBranch, STEPS, withRunRepo } from "../../support/schedule-run.ts";
import { endWithin } from "../../support/signals.ts";

// The configuration of the integration tests sets the marker, and this test is about the wait.
Reflect.deleteProperty(process.env, "FX_MACHINE");

it("REQ-086/S-1/AC-1 the scheduler prints, once for each holder, who holds the turn that its acceptance waits for", async () => {
  await withTurnHome(async (world) => {
    await withRunRepo(async ({ root }) => {
      await landOnBranch(root, "REQ-010");
      for (const path of [GATES, STEPS]) await age(root, path);
      const line = (holder: Parameters<typeof waitingLine>[1]): string => `REQ-010 acceptance is ${waitingLine(world, holder)}`;
      const first = await holdTurn(world);
      const scheduler = world.processes.start(["schedule", "run", "--json"], root, { HOME: world.home, FX_ACTOR: "orchestrator" });
      try {
        await says(scheduler, line(first));
        // In a group of its own: known here, so that it ends with the test also when the scheduler leaves it.
        world.processes.add(...(childrenNow(root)?.children ?? []).flatMap(({ pid }) => (typeof pid === "number" ? [pid] : [])));
        // Time for three more cycles of the scheduler, which says it once.
        await new Promise((settle) => setTimeout(settle, 3500));
        expect(scheduler.output().split("is waiting for the machine turn").length - 1, scheduler.output()).toBe(1);
        expect(scheduler.stdout()).not.toContain(HOLDER_COMMAND);
      } finally {
        // It ends its child, which is in a group of its own.
        await endWithin(scheduler, scheduler.signal("SIGTERM"), 30_000);
      }
    });
  });
});
