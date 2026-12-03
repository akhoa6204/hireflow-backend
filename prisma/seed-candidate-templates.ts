import { demoDatabase, seedCandidateTemplates } from "./demo-seed";

const db = demoDatabase();
db.$transaction(tx => seedCandidateTemplates(tx))
  .then(() => console.log("HireFlow candidate templates updated."))
  .catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
