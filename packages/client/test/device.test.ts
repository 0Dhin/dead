/**
 * THE DEVICE CLASSIFIER (ADR 0116) — one case per rule, and one per table row.
 *
 * The reason this file can exist at all is the split in `device.ts`: the
 * rules are a pure function over a struct, so every interesting machine — a
 * software adapter, a compatibility-mode phone, a browser that strips
 * `adapter.info`, a 4 GB laptop — is a literal here rather than a device
 * nobody owns. The browser half (`probeSignals`) is what cannot be tested
 * this way, which is exactly why it does nothing but read and guard.
 *
 * The table rows each get a case with a REAL string, because that is the part
 * that will be wrong: what a driver actually reports is not guessable, and a
 * row nobody can reach is worse than no row.
 */
import { describe, expect, it } from 'vitest'
import {
  DEVICE_CLASSIFIER_VERSION,
  KNOWN_GPUS,
  classify,
  describeDevice,
  gpuHaystack,
  matchGpu,
  parseDeviceOverride,
  pickBackend,
  unknownDevice,
  type AdapterInfo,
  type DeviceSignals,
  type GpuTier,
} from '../src/device'

const info = (s: Partial<AdapterInfo>): AdapterInfo => ({ vendor: '', architecture: '', device: '', description: '', ...s })

const signals = (over: Partial<DeviceSignals> = {}): DeviceSignals => ({
  handheld: false,
  shortSideCss: 1080,
  dpr: 1,
  cores: 8,
  memoryGB: null,
  uaMobile: null,
  appleMobile: false,
  adapter: null,
  compat: false,
  features: { timestampQuery: true, float32Filterable: true, textureCompression: true },
  limits: { maxTextureDimension2D: 8192, maxStorageBufferBindingSize: null, maxColorAttachmentBytesPerSample: null },
  reducedMotion: false,
  ...over,
})

describe('the GPU table', () => {
  it('names the parts people actually hold', () => {
    // Strings taken from what Chrome reports, not invented: the model lives
    // in `description` on Windows and in `architecture` on Android, which is
    // why the matcher joins all four fields before testing.
    const cases: [AdapterInfo, string, GpuTier][] = [
      [info({ vendor: 'nvidia', description: 'NVIDIA GeForce RTX 4080' }), 'nvidia', 3],
      [info({ vendor: 'amd', description: 'AMD Radeon RX 7900 XT' }), 'amd', 3],
      [info({ vendor: 'amd', description: 'AMD Radeon 780M Graphics' }), 'amd-integrated', 2],
      [info({ vendor: 'intel', description: 'Intel(R) Arc(tm) A770 Graphics' }), 'intel-arc', 2],
      [info({ vendor: 'intel', description: 'Intel(R) Iris(R) Xe Graphics' }), 'intel', 1],
      [info({ vendor: 'apple', architecture: 'common-3' }), 'apple', 2],
      [info({ vendor: 'qualcomm', architecture: 'adreno-830' }), 'adreno-8xx', 2],
      [info({ vendor: 'qualcomm', architecture: 'adreno-740' }), 'adreno-7xx', 2],
      [info({ vendor: 'qualcomm', architecture: 'adreno-640' }), 'adreno-6xx', 1],
      [info({ vendor: 'qualcomm', architecture: 'adreno-530' }), 'adreno-old', 0],
      [info({ vendor: 'arm', architecture: 'immortalis-g720' }), 'mali-immortalis', 2],
      [info({ vendor: 'arm', architecture: 'mali-g710' }), 'mali-5th-gen', 2],
      [info({ vendor: 'arm', architecture: 'mali-g57' }), 'mali-valhall', 1],
      [info({ vendor: 'arm', architecture: 'mali-t880' }), 'mali-old', 0],
      [info({ vendor: 'samsung', architecture: 'xclipse-940' }), 'xclipse', 2],
      [info({ vendor: 'imagination', architecture: 'powervr-b-series' }), 'powervr', 1],
      [info({ vendor: 'google', architecture: 'swiftshader' }), 'software', 0],
      [info({ description: 'Microsoft Basic Render Driver' }), 'software', 0],
    ]
    for (const [adapter, name, tier] of cases) {
      const row = matchGpu(adapter)
      expect(row?.name, gpuHaystack(adapter)).toBe(name)
      expect(row?.tier, name).toBe(tier)
    }
  })

  it('puts the specific rows before the families that would swallow them', () => {
    // ORDER IS THE RULE HERE — first match wins. An Arc part reports vendor
    // "intel" and an integrated Radeon reports "amd", so both would be
    // classified a whole tier wrong if the bare-vendor rows came first.
    const at = (name: string): number => KNOWN_GPUS.findIndex((r) => r.name === name)
    expect(at('software')).toBe(0)
    expect(at('intel-arc')).toBeLessThan(at('intel'))
    expect(at('amd-integrated')).toBeLessThan(at('amd'))
    expect(at('adreno-8xx')).toBeLessThan(at('adreno-old'))
    expect(at('mali-immortalis')).toBeLessThan(at('mali-old'))
    expect(at('adreno-6xx')).toBeLessThan(at('qualcomm'))
  })

  it('matches nothing when there is nothing to match', () => {
    expect(matchGpu(null)).toBe(null)
    expect(matchGpu(info({}))).toBe(null)
    expect(gpuHaystack(null)).toBe('')
  })
})

describe('classify — the class', () => {
  it('reads a coarse pointer and a short side as a phone or a tablet', () => {
    // The gap the threshold sits in is wide: the widest phone is ~440 CSS px
    // and the narrowest tablet (iPad mini) is 744.
    expect(classify(signals({ handheld: true, shortSideCss: 393 })).class).toBe('phone')
    expect(classify(signals({ handheld: true, shortSideCss: 430 })).class).toBe('phone')
    expect(classify(signals({ handheld: true, shortSideCss: 744 })).class).toBe('tablet')
    expect(classify(signals({ handheld: true, shortSideCss: 1024 })).class).toBe('tablet')
  })

  it('calls an integrated part a laptop and a discrete one a desktop', () => {
    // It never claims to know the chassis — what it is actually saying is
    // "this machine has a laptop's power budget", and a gaming laptop with a
    // discrete GPU does not.
    expect(classify(signals({ adapter: info({ vendor: 'intel', description: 'Iris Xe' }) })).class).toBe('laptop')
    expect(classify(signals({ adapter: info({ vendor: 'apple', architecture: 'common-3' }) })).class).toBe('laptop')
    expect(classify(signals({ adapter: info({ vendor: 'nvidia', description: 'RTX 4080' }) })).class).toBe('desktop')
  })

  it('falls back to core count when the browser strips the adapter', () => {
    // Safari and Firefox may report nothing. Guessing LAPTOP is the cheaper
    // mistake: a desktop that boots one tier low costs a click, a laptop that
    // boots one tier high stutters until somebody notices.
    expect(classify(signals({ adapter: null, cores: 16 })).class).toBe('desktop')
    expect(classify(signals({ adapter: null, cores: 4 })).class).toBe('laptop')
    expect(classify(signals({ adapter: null, cores: null })).class).toBe('laptop')
  })
})

describe('classify — the tier', () => {
  it('takes the table row when there is one', () => {
    expect(classify(signals({ adapter: info({ vendor: 'nvidia', description: 'RTX 4090' }) })).gpu).toBe(3)
    expect(classify(signals({ adapter: info({ vendor: 'google', architecture: 'swiftshader' }) })).gpu).toBe(0)
  })

  it('trusts an iPhone that will not name its GPU', () => {
    // Safari reports no adapter info at all, and every iPhone that runs
    // WebGPU is an A-series with a real GPU — the UA's own claim is worth
    // more than a shrug here. It arrives as a SIGNAL rather than a
    // `navigator` read inside the classifier, which is why this case is
    // reachable from a test at all.
    expect(classify(signals({ handheld: true, shortSideCss: 393, adapter: null, appleMobile: true })).gpu).toBe(2)
    expect(classify(signals({ handheld: true, shortSideCss: 393, adapter: null, uaMobile: true })).gpu).toBe(2)
    expect(classify(signals({ handheld: true, shortSideCss: 393, adapter: null, uaMobile: null })).gpu).toBe(1)
  })

  it('caps compatibility mode at tier 1 whatever the part is', () => {
    // Compat's limits are what bite, not its throughput: a tier that cannot
    // build its pipelines is not a tier this machine has.
    const p = classify(signals({ adapter: info({ vendor: 'qualcomm', architecture: 'adreno-830' }), handheld: true, shortSideCss: 412, compat: true }))
    expect(p.gpu).toBe(1)
    expect(p.reasons.some((r) => r.includes('compatibility'))).toBe(true)
  })

  it('caps a memory-poor machine, and a part with no compressed textures', () => {
    expect(classify(signals({ adapter: info({ vendor: 'apple' }), memoryGB: 4 })).gpu).toBe(1)
    expect(classify(signals({ adapter: info({ vendor: 'apple' }), memoryGB: 8 })).gpu).toBe(2)
    expect(
      classify(signals({ adapter: info({ vendor: 'nvidia', description: 'RTX 4090' }), features: { timestampQuery: true, float32Filterable: true, textureCompression: false } })).gpu,
    ).toBe(1)
  })

  it('only ever caps DOWN', () => {
    // Every cap in the function is a floor-ward move, so no combination of
    // them can produce a tier higher than the table said.
    const base = classify(signals({ adapter: info({ vendor: 'nvidia', description: 'RTX 4090' }) })).gpu
    for (const over of [{ compat: true }, { memoryGB: 2 }, { memoryGB: 4, compat: true }]) {
      expect(classify(signals({ adapter: info({ vendor: 'nvidia', description: 'RTX 4090' }), ...over })).gpu).toBeLessThanOrEqual(base)
    }
  })
})

describe('classify — the contract', () => {
  it('never throws, whatever it is handed', () => {
    // The caller is a boot path over a browser API surface where every field
    // is optional in practice. A classifier that throws takes the game down.
    expect(() =>
      classify(signals({ adapter: info({}), cores: null, memoryGB: null, shortSideCss: 0, handheld: true })),
    ).not.toThrow()
    expect(() => classify(unknownDevice().signals)).not.toThrow()
  })

  it('says why, in order', () => {
    // The reasons are the diagnosis: a wrong answer has to be readable from a
    // screenshot of the dev panel or a console paste, not from a debugger.
    const p = classify(signals({ handheld: true, shortSideCss: 393, adapter: info({ vendor: 'qualcomm', architecture: 'adreno-640' }) }))
    expect(p.reasons.length).toBeGreaterThanOrEqual(2)
    expect(p.reasons[0]).toContain('phone')
    expect(p.reasons.join(' ')).toContain('adreno-6xx')
    expect(describeDevice(p)).toContain('phone/1')
  })

  it('stamps its version so an old answer is recognisable', () => {
    expect(classify(signals()).version).toBe(DEVICE_CLASSIFIER_VERSION)
  })

  it('answers in the middle of the range when it knows nothing', () => {
    // What a headless caller — a test, a studio page — runs at. Deliberately
    // not the bottom: a tool rendering at the escape hatch would be lying
    // about what the game looks like.
    const p = unknownDevice()
    expect(p.class).toBe('desktop')
    expect(p.gpu).toBe(2)
    expect(p.forced).toBe(false)
  })
})

describe('the URL override', () => {
  it('reads a class and a tier', () => {
    expect(parseDeviceOverride('?device=phone&gpu=1')).toEqual({ class: 'phone', gpu: 1 })
    expect(parseDeviceOverride('?gpu=0')).toEqual({ gpu: 0 })
    expect(parseDeviceOverride('?device=tablet')).toEqual({ class: 'tablet' })
  })

  it('ignores what it cannot use, rather than guessing', () => {
    expect(parseDeviceOverride('')).toBeUndefined()
    expect(parseDeviceOverride('?device=toaster')).toBeUndefined()
    expect(parseDeviceOverride('?gpu=9')).toBeUndefined()
    expect(parseDeviceOverride('?gpu=nine')).toBeUndefined()
    // `Number('')` is 0, which is a VALID tier — the same trap
    // `readSettingIndex` documents, in a new place. A bare `?gpu` must not
    // silently force the software tier.
    expect(parseDeviceOverride('?gpu=')).toBeUndefined()
  })

  it('marks a forced profile, so the panel can say so', () => {
    const p = classify(signals(), { class: 'phone', gpu: 1 })
    expect(p.class).toBe('phone')
    expect(p.gpu).toBe(1)
    expect(p.forced).toBe(true)
    expect(describeDevice(p)).toContain('forced')
  })
})

describe('pickBackend (ADR 0128)', () => {
  it('draws a handheld through WebGL and a desk through WebGPU', () => {
    expect(pickBackend('', true, true)).toBe('webgl')
    expect(pickBackend('', false, true)).toBe('webgpu')
  })
  it('takes WebGL where the browser has no WebGPU, even when WebGPU is asked for', () => {
    expect(pickBackend('', false, false)).toBe('webgl')
    expect(pickBackend('?gl=webgpu', false, false)).toBe('webgl')
  })
  it('lets the URL force either for one tab', () => {
    expect(pickBackend('?gl=webgl', false, true)).toBe('webgl')
    expect(pickBackend('?gl=webgpu', true, true)).toBe('webgpu')
    expect(pickBackend('?gl=nonsense', true, true)).toBe('webgl')
  })
})
