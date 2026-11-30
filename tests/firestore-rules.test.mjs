import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  assertFails,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
} from "firebase/firestore";

const RULES_PATH = path.resolve(process.cwd(), "firestore.rules");
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;

if (!EMULATOR_HOST) {
  console.error(
    "FIRESTORE_EMULATOR_HOST is not set. Run via `firebase emulators:exec --only firestore \"npm run test:rules\"`."
  );
  process.exit(1);
}

const [host, portStr] = EMULATOR_HOST.split(":");
const port = Number(portStr) || 8080;

describe("firestore.rules fail-closed verification", () => {
  let testEnv;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: "serial-exit-rules-test",
      firestore: {
        rules: fs.readFileSync(RULES_PATH, "utf8"),
        host,
        port,
      },
    });
  });

  after(async () => {
    await testEnv?.cleanup();
  });

  for (const colName of ["leads", "communications", "automation_logs", "enquiries"]) {
    it(`denies unauthenticated get, list, create, update, and delete on ${colName}`, async () => {
      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const targetDoc = doc(unauthDb, colName, "sample-id");

      await assertFails(getDoc(targetDoc));
      await assertFails(getDocs(collection(unauthDb, colName)));
      await assertFails(
        setDoc(targetDoc, {
          name: "Attacker",
          email: "attacker@evil.example",
          message: "Unauthorized direct client write",
        })
      );
      await assertFails(updateDoc(targetDoc, { status: "compromised" }));
      await assertFails(deleteDoc(targetDoc));
    });
  }

  it("denies signed-in arbitrary client reads/writes as well (server-only Admin SDK architecture)", async () => {
    const authDb = testEnv.authenticatedContext("arbitrary-user-uid").firestore();
    const targetDoc = doc(authDb, "leads", "sample-id");

    await assertFails(getDoc(targetDoc));
    await assertFails(getDocs(collection(authDb, "leads")));
    await assertFails(setDoc(targetDoc, { name: "Test" }));
  });
});
