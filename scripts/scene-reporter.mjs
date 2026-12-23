// Writes the payloads of the test scenes to SCENES_OUT, for scripts/discord-preview.mjs.
import { writeFileSync } from "node:fs";

export default class SceneReporter {
  scenes = [];
  onTestCaseResult(testCase) {
    this.scenes.push(...(testCase.meta().scenes ?? []));
  }
  onTestRunEnd() {
    writeFileSync(process.env.SCENES_OUT, JSON.stringify(this.scenes));
  }
}
