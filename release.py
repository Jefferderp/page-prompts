"""Build a reproducible unpacked-extension archive without repository extras."""
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parent
source = root / 'extension'
version = json.loads((source / 'manifest.json').read_text())['version']
archive = root / 'dist' / f'page-prompts-{version}.zip'
archive.parent.mkdir(exist_ok=True)
files = '''manifest.json worker.js settings.js api.js source.js embed.js youtube.js
overlay.js frame.js frame.css markdown.js marked.esm.js marked-LICENSE.txt theme.js
options.html options.js panel.html panel.js style.css icon16.png icon32.png icon48.png icon128.png'''.split()
with ZipFile(archive, 'w') as z:
    for name in sorted(files):
        info = ZipInfo(name)
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        z.writestr(info, (source / name).read_bytes(), compress_type=ZIP_DEFLATED)
with ZipFile(archive) as z:
    assert z.testzip() is None
    for name in files:
        assert z.read(name) == (source / name).read_bytes()
print(archive)
