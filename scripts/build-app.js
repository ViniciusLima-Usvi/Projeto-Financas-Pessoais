const fs = require("fs");
const path = require("path");

const projectRoot = path.resolve(__dirname, "..");
const bundlePath = path.join(projectRoot, "app.js");
const sourceDir = path.join(projectRoot, "app");

const sections = [
  ["01-core-auth.js", 1, 570],
  ["02-finance.js", 571, 1330],
  ["03-dashboard.js", 1331, 1779],
  ["04-cards.js", 1780, 2066],
  ["05-dialogs-planning.js", 2067, 2857],
  ["06-import.js", 2858, 3188],
  ["07-events.js", 3189, 3959]
];

function readLines(filePath) {
  return fs.readFileSync(filePath, "utf8").split(/\r?\n/);
}

function extract() {
  const lines = readLines(bundlePath);
  fs.mkdirSync(sourceDir, { recursive: true });

  for (const [fileName, firstLine, lastLine] of sections) {
    const contents = lines.slice(firstLine - 1, lastLine).join("\n") + "\n";
    fs.writeFileSync(path.join(sourceDir, fileName), contents, "utf8");
  }
}

function build() {
  const contents = sections
    .map(([fileName]) => fs.readFileSync(path.join(sourceDir, fileName), "utf8").replace(/\s+$/, ""))
    .join("\n\n") + "\n";
  fs.writeFileSync(bundlePath, contents, "utf8");
}

const command = process.argv[2];
if (command === "extract") {
  extract();
  build();
} else if (command === "build") {
  build();
} else {
  console.error("Use: node scripts/build-app.js extract|build");
  process.exitCode = 1;
}
