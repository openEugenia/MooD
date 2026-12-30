import { Repository } from "@openeugenia/mood";
import { folder } from "@openeugenia/mood/fs";
import { Author } from "./classes.ts";

const repository = await Repository.open(folder("path/to/repository"), { classes: [Author] });

for (const problem of repository.validate()) console.log(problem.path, problem.message);

for (const author of repository.find(Author)) {
  console.log(author.full_name());
  author.update({ affiliation: "Another university" });
}

await repository.save(); // Only writes the files that changed
