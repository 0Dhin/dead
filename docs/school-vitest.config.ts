import config from '../site/vitest.config'

export default { ...config, test: { ...config.test, include: ['test/school-integration.test.ts', 'test/scooter-animation.test.ts', 'test/school-lighting.test.ts'] } }
