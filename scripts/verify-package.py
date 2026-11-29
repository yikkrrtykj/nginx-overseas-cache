"""Reject unexpected paths, missing entries, duplicate members and non-regular files."""
import argparse
import tarfile
from pathlib import Path, PurePosixPath


def verify(archive, root):
    manifest = Path(__file__).with_name("release-files.txt")
    paths = manifest.read_text(encoding="ascii").splitlines()
    files = {f"{root}/{path}" for path in paths}
    if len(files) != len(paths) or not files:
        raise ValueError("Invalid release file allowlist")
    directories = {str(parent) for path in files for parent in PurePosixPath(path).parents if parent.parts}
    seen = set()
    with tarfile.open(archive, "r|gz") as package:
        for member in package:
            path = member.name
            allowed = (member.isfile() and path in files) or (member.isdir() and path in directories)
            if not allowed or path in seen:
                raise ValueError("Unexpected package entry or member type: " + ascii(path))
            if member.isfile() and member.size == 0:
                raise ValueError("Empty package entry: " + ascii(path))
            seen.add(path)
    missing = (files | directories) - seen
    if missing:
        raise ValueError("Missing package entries: " + ascii(sorted(missing)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("root")
    args = parser.parse_args()
    try:
        verify(args.archive, args.root)
    except (OSError, ValueError, tarfile.TarError) as error:
        parser.exit(1, f"{error}\n")
    print(f"Package manifest verified: {args.archive.name}")
