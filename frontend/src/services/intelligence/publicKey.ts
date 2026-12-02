/**
 * Public recipient encryption key for Sparkle Authorised Administrative Analytics.
 * SECURITY: ONLY the RSA-4096 PUBLIC KEY lives here. The private decryption key
 * is never bundled into the client or APK and resides strictly in the isolated server KMS/keyring.
 */
export const ANALYTICS_PUBLIC_KEY_CONFIG = {
  keyId: "sparkle-intel-k1",
  keyVersion: 1,
  algorithm: 'RSA-OAEP-SHA256+AES-256-GCM' as const,
  publicKeyPem: "-----BEGIN PUBLIC KEY-----\nMIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEA2pgCk2lFfR13Wo9EFaTp\nWiKx4V+gbWXYqase7BNffT3o3DWndwGocuM1/yD5guQCNH8G9MVeiEzTgCB4XIFR\nrb8Vv7N9XY9I8mTngBNCkz7bDDXnUytuMW1Jx2GoVo4QluyI8Oo+snwmqglcc128\ndCsckN9LnXqG+Q5X2LhTib6/DP+V7kV/pa+tgwIEtZlhvnXigEom/Ni5zMWq7ef7\nVxOgTf7Y16R5Xd2iz81CBfTnG0s4pTUz4L2naMRecwc7Lf6mgVNww4KGDbOk+XM+\nrIEkciKdFyLjG4yaucsn14lM5sVJbaY66XmUw74KQICiW35wP0ZXnH4jLS1VeiWz\ncyG/vrtgn+syvA6p8ZF3AC98aU+wZju4RD96DdpHL5Ctss6Fk64D2H359N/n04SF\n1f3kAc3C7O+ulckfkUTSFkhbKyIm/SRBkg+HTaqSqvdxZlqwjAa81LN4j6OJ/HPg\nnCJrzDlqpjsI6A89tH0B4kjCSD5Jk/H1ahgt9omHltEp2iLKdZFKE5+69w+Gsp0V\nCLlQsxxKZlnInF2A+shKl5xHRVTAewO6jlonkxUzQqDkCSmd3PBcrDSdMTFBIBnM\nENUo9LJq7tT9jlz3dCNoWevwXq/ofTvLjfu+Ha14UCucDZ2LUT4bbL7WQ3PW+wCE\nfcQBU+5LbnE5yHQqOn6Q3UsCAwEAAQ==\n-----END PUBLIC KEY-----\n",
};
