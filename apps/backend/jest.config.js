module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/__tests__/**/*.test.[jt]s'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  transform: {
    '^.+\\.tsx?$': [
      '@swc/jest',
      {
        jsc: {
          parser: {
            syntax: 'typescript',
          },
          target: 'es2022',
        },
        module: {
          type: 'commonjs',
        },
      },
    ],
  },
  moduleNameMapper: {
    '^@shared$': '<rootDir>/../../libs/shared/src/index.ts',
    '^@interfaces$': '<rootDir>/src/interfaces/index.ts',
    '^@utils$': '<rootDir>/src/utils/index.ts',
    '^@constants$': '<rootDir>/src/constants.ts',
  },
};
