export default {
  displayName: 'mobile-shared-features-recordings',
  preset: '../../../../../jest.preset.js',
  testEnvironment: 'node',
  moduleNameMapper: {
    '^@open-webui-react-native/shared/data-access/storage$':
      '<rootDir>/../../../../shared/data-access/storage/src/index.ts',
  },
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleFileExtensions: ['ts', 'js'],
  coverageDirectory: '../../../../../coverage/libs/mobile/shared/features/recordings',
};
