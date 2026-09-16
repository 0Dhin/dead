"""Build bounded-resolution School textures; keep geometry and desktop assets.

Run: python docs/build-school-mobile.py
Requires Pillow. Resampling is the only lossy step; resized output is PNG.
"""
from copy import deepcopy
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import json
from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / 'site/public/school'
MAX_EDGE = 256  # About 67 MiB RGBA+mips for this map, versus 544 MiB full size.


def build():
    original = json.loads((ROOT / 'school.gltf').read_text(encoding='utf-8'))
    mobile = deepcopy(original)
    (ROOT / 'mobile').mkdir(exist_ok=True)
    before_pixels = after_pixels = generated_bytes = 0
    for source, target in zip(original['images'], mobile['images']):
        with Image.open(ROOT / source['uri']) as image:
            width, height = image.size
            before_pixels += width * height
            if max(width, height) > MAX_EDGE:
                scale = MAX_EDGE / max(width, height)
                size = (max(1, round(width * scale)), max(1, round(height * scale)))
                # Keep alpha; never introduce JPEG artifacts into normal/data maps.
                resized = image.convert('RGBA').resize(size, Image.Resampling.LANCZOS)
                output = BytesIO()
                resized.save(output, format='PNG', optimize=True)
                data = output.getvalue()
                uri = 'mobile/' + sha256(data).hexdigest()[:20] + '.png'
                (ROOT / uri).write_bytes(data)
                target['uri'] = uri
                target['mimeType'] = 'image/png'
                generated_bytes += len(data)
                after_pixels += size[0] * size[1]
            else:
                after_pixels += width * height
    (ROOT / 'school-mobile.gltf').write_text(
        json.dumps(mobile, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(json.dumps({'images': len(mobile['images']), 'generatedBytes': generated_bytes,
                      'originalTextureMiB': before_pixels * 16 / 3 / 1024**2,
                      'mobileTextureMiB': after_pixels * 16 / 3 / 1024**2}))


if __name__ == '__main__':
    build()
