import { getBaseUrl } from './config';

describe('WeKnora API config', () => {
  it('uses the built-in Guohe backend', () => {
    expect(getBaseUrl()).toBe('https://mh.sgszai.com/weknora');
  });
});
