// Creates the git-ignored environment files from the example on a fresh clone,
// so the 'local' build works without real keys. Never overwrites existing files.
const fs = require('fs');
const dir = 'src/environments';
for (const name of ['environment.ts', 'environment.prod.ts']) {
  const target = `${dir}/${name}`;
  if (!fs.existsSync(target)) {
    fs.copyFileSync(`${dir}/environment.example.ts`, target);
    console.log(`Created ${target} from environment.example.ts`);
  }
}
