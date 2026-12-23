require('@jest/globals').jest.mock('./src/utils/clock', () => ({ __esModule: true, default: { now: () => Date.now() } }));
