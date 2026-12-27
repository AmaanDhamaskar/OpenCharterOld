#include "cms-qualification.h"

#include <string.h>

#include <openssl/cms.h>
#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/ess.h>

static int algorithm_is(const X509_ALGOR *algorithm, int nid, int allow_absent)
{
    const ASN1_OBJECT *oid;
    int type;
    if (algorithm == NULL)
        return 0;
    X509_ALGOR_get0(&oid, &type, NULL, algorithm);
    return OBJ_obj2nid(oid) == nid &&
           (type == V_ASN1_NULL || (allow_absent && type == V_ASN1_UNDEF));
}

static const void *single_attribute(const CMS_SignerInfo *signer, int nid, int type)
{
    /* OpenSSL index -3 requires a single occurrence with a single value. */
    return CMS_signed_get0_data_by_OBJ(signer, OBJ_nid2obj(nid), -3, type);
}

static int matches_signing_certificate(const CMS_SignerInfo *signer, const X509 *leaf)
{
    const ASN1_STRING *actual = single_attribute(signer, NID_id_smime_aa_signingCertificateV2,
                                                 V_ASN1_SEQUENCE);
    if (actual == NULL)
        return 0;

    ESS_SIGNING_CERT_V2 *expected = OSSL_ESS_signing_cert_v2_new_init(EVP_sha256(), leaf, NULL, 1);
    unsigned char *der = NULL;
    int length = expected == NULL ? 0 : i2d_ESS_SIGNING_CERT_V2(expected, &der);
    int ok = length > 0 && length == ASN1_STRING_length(actual) &&
             CRYPTO_memcmp(der, ASN1_STRING_get0_data(actual), (size_t)length) == 0;
    OPENSSL_free(der);
    ESS_SIGNING_CERT_V2_free(expected);
    return ok;
}

static int includes_certificates(CMS_ContentInfo *cms, const struct oc_certificate_bundle *bundle)
{
    STACK_OF(X509) *embedded = CMS_get1_certs(cms);
    int chain_length = bundle->chain == NULL ? 0 : sk_X509_num(bundle->chain);
    int ok = sk_X509_num(embedded) == chain_length + 1;
    for (int i = 0; ok && i <= chain_length; i++) {
        X509 *expected = i == 0 ? bundle->leaf : sk_X509_value(bundle->chain, i - 1);
        int matches = 0;
        for (int j = 0; j <= chain_length; j++)
            matches += X509_cmp(expected, sk_X509_value(embedded, j)) == 0;
        ok = matches == 1;
    }
    sk_X509_pop_free(embedded, X509_free);
    return ok;
}

static int matches_profile(CMS_ContentInfo *cms, const struct oc_certificate_bundle *bundle,
                           const unsigned char *digest)
{
    if (OBJ_obj2nid(CMS_get0_type(cms)) != NID_pkcs7_signed ||
        OBJ_obj2nid(CMS_get0_eContentType(cms)) != NID_pkcs7_data ||
        CMS_is_detached(cms) != 1)
        return 0;

    STACK_OF(CMS_SignerInfo) *signers = CMS_get0_SignerInfos(cms);
    if (sk_CMS_SignerInfo_num(signers) != 1)
        return 0;

    CMS_SignerInfo *signer = sk_CMS_SignerInfo_value(signers, 0);
    X509_ALGOR *digest_algorithm = NULL, *signature_algorithm = NULL;
    CMS_SignerInfo_get0_algs(signer, NULL, NULL, &digest_algorithm, &signature_algorithm);
    const ASN1_OBJECT *content_type = single_attribute(signer, NID_pkcs9_contentType, V_ASN1_OBJECT);
    const ASN1_OCTET_STRING *message_digest = single_attribute(signer, NID_pkcs9_messageDigest,
                                                              V_ASN1_OCTET_STRING);
    const ASN1_TIME *signing_time = single_attribute(signer, NID_pkcs9_signingTime, V_ASN1_UTCTIME);
    if (signing_time == NULL)
        signing_time = single_attribute(signer, NID_pkcs9_signingTime, V_ASN1_GENERALIZEDTIME);

    return CMS_SignerInfo_cert_cmp(signer, bundle->leaf) == 0 &&
           algorithm_is(digest_algorithm, NID_sha256, 1) &&
           algorithm_is(signature_algorithm, NID_rsaEncryption, 0) &&
           CMS_signed_get_attr_count(signer) == 4 && CMS_unsigned_get_attr_count(signer) <= 0 &&
           content_type != NULL && OBJ_obj2nid(content_type) == NID_pkcs7_data &&
           message_digest != NULL && ASN1_STRING_length(message_digest) == OC_PDF_SEAL_DIGEST_BYTES &&
           CRYPTO_memcmp(ASN1_STRING_get0_data(message_digest), digest, OC_PDF_SEAL_DIGEST_BYTES) == 0 &&
           signing_time != NULL && ASN1_TIME_check(signing_time) &&
           matches_signing_certificate(signer, bundle->leaf) && includes_certificates(cms, bundle);
}

int oc_qualify_detached_seal(const struct oc_certificate_bundle *bundle,
                             time_t verification_time, enum oc_pdf_seal_profile profile,
                             const unsigned char *pin, size_t pin_length,
                             const unsigned char *digest, size_t digest_length,
                             struct oc_detached_seal *output)
{
    const unsigned int flags = CMS_PARTIAL | CMS_DETACHED | CMS_BINARY;
    unsigned char fingerprint[OC_SEAL_FINGERPRINT_BYTES];
    CMS_ContentInfo *cms = NULL;
    BIO *encoded = NULL;
    char *der = NULL;
    int ok = 0;

    if (output != NULL)
        OPENSSL_cleanse(output, sizeof(*output));
    if (output == NULL || profile != OC_PDF_SEAL_V1 ||
        pin == NULL || pin_length != sizeof(fingerprint) ||
        digest == NULL || digest_length != OC_PDF_SEAL_DIGEST_BYTES ||
        !oc_check_seal_certificate(bundle, verification_time, pin, pin_length, fingerprint))
        goto done;

    cms = CMS_sign_ex(NULL, NULL, bundle->chain, NULL, flags, NULL, NULL);
    if (cms == NULL ||
        CMS_add1_signer(cms, bundle->leaf, bundle->key, EVP_sha256(),
                        CMS_CADES | CMS_NOSMIMECAP) == NULL ||
        !CMS_final_digest(cms, digest, OC_PDF_SEAL_DIGEST_BYTES, NULL, flags))
        goto done;

    int der_length = i2d_CMS_ContentInfo(cms, NULL);
    if (der_length <= 0 || der_length > OC_PDF_SEAL_DER_CAPACITY ||
        !matches_profile(cms, bundle, digest))
        goto done;

    encoded = BIO_new(BIO_s_mem());
    if (encoded == NULL || i2d_CMS_bio(encoded, cms) != 1 ||
        BIO_get_mem_data(encoded, &der) != der_length || der == NULL)
        goto done;

    memcpy(output->der, der, (size_t)der_length);
    output->length = (size_t)der_length;
    ok = 1;

done:
    if (encoded != NULL) {
        long length = BIO_get_mem_data(encoded, &der);
        if (length > 0)
            OPENSSL_cleanse(der, (size_t)length);
    }
    BIO_free(encoded);
    CMS_ContentInfo_free(cms);
    OPENSSL_cleanse(fingerprint, sizeof(fingerprint));
    ERR_clear_error();
    return ok;
}
