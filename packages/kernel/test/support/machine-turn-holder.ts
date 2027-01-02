/**
 * A program: `<home> <checkout> <command> [<repeatMs>]`. REQ-086/S-1, a command that asks for the turn of the machine, with its own environment.
 * It prints what the turn prints while it waits, then `held`, and keeps the turn until it is killed; or `no turn`, and ends.
 */
import { takeMachineTurn } from "../../src/state/machine-turn.ts";

const [home = "", checkout = "", command = "", repeat] = process.argv.slice(2);
const turn = await takeMachineTurn({ home, checkout, command, env: process.env, print: (line: string) => { console.log(line); }, ...(repeat === undefined ? {} : { repeatMs: Number(repeat) }) });
console.log(turn === undefined ? "no turn" : "held");
if (turn !== undefined) setInterval(() => turn, 1000);
