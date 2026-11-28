"""Create the deterministic CycloneDX inventory shipped in each Linux package."""
import json
import pathlib
import subprocess
import sys


def modules():
    output = subprocess.check_output(
        ["go", "list", "-mod=readonly", "-m", "-f",
         "{{if not .Main}}{{.Path}} {{.Version}} {{.Sum}}{{end}}", "all"], text=True
    )
    licenses = {
        "github.com/gorilla/websocket": "BSD-2-Clause",
        "golang.org/x/net": "BSD-3-Clause",
        "golang.org/x/text": "BSD-3-Clause",
    }
    for line in output.splitlines():
        parts = line.split()
        if not parts:
            continue
        name, version = parts[:2]
        item = {"type": "library", "name": name, "version": version,
                "purl": f"pkg:golang/{name}@{version}"}
        if name in licenses:
            item["licenses"] = [{"license": {"id": licenses[name]}}]
        if len(parts) == 3:
            item["properties"] = [{"name": "go:module:sum", "value": parts[2]}]
        yield item


def main():
    commit, tree, version, output = sys.argv[1:]
    go_version = subprocess.check_output(["go", "env", "GOVERSION"], text=True).strip()
    components = list(modules()) + [{
        "type": "framework", "name": "Go runtime", "version": go_version,
        "licenses": [{"license": {"id": "BSD-3-Clause"}}],
    }]
    web = json.loads(pathlib.Path("web/package-lock.json").read_text(encoding="utf-8"))
    for path, meta in sorted(web["packages"].items()):
        if path and "version" in meta:
            name = path.rsplit("node_modules/", 1)[1]
            components.append({"type": "library", "name": name, "version": meta["version"],
                               "scope": "excluded",
                               "properties": [{"name": "overseas-cache:scope", "value": "build/test only"}]})
    inventory = {
        "bomFormat": "CycloneDX", "specVersion": "1.6", "version": 1,
        "metadata": {"component": {"type": "application", "name": "nginx-overseas-cache", "version": version,
                                   "properties": [{"name": "git:commit", "value": commit},
                                                  {"name": "git:tree", "value": tree}]}},
        "components": components,
    }
    destination = pathlib.Path(output) / "sbom.cdx.json"
    destination.write_text(json.dumps(inventory, sort_keys=True, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
