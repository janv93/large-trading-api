require('@jest/globals').jest.mock('@clock', () => ({ __esModule: true, default: { now: () => Date.now() } }));
