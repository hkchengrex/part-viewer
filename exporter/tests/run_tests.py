"""Runs the exporter's unittest tests under FreeCAD's interpreter.

npm run test:exporter -> "<freecadPython>" exporter/tests/run_tests.py [-v] [pattern]

Discovers test_*.py in this folder. Exits 0 when every test passes (including when there are none
yet), 1 otherwise. Owned by the exporter agent from the kit's hand-over on.
"""

import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
EXPORTER_DIR = os.path.dirname(HERE)


def main(argv):
    verbosity = 2 if "-v" in argv else 1
    patterns = [a for a in argv if not a.startswith("-")]
    pattern = patterns[0] if patterns else "test_*.py"
    for path in (EXPORTER_DIR, HERE):
        if path not in sys.path:
            sys.path.insert(0, path)
    suite = unittest.TestLoader().discover(start_dir=HERE, pattern=pattern, top_level_dir=HERE)
    result = unittest.TextTestRunner(stream=sys.stderr, verbosity=verbosity).run(suite)
    print(
        "exporter tests: ran %d, failures %d, errors %d, skipped %d"
        % (result.testsRun, len(result.failures), len(result.errors), len(result.skipped))
    )
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
