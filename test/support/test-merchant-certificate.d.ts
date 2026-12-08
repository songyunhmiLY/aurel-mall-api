export interface TestMerchantCertificate {
    certificatePem: string;
    privateKeyPem: string;
    bundle: string;
}
export declare function generateMerchantCertificate(): TestMerchantCertificate;
