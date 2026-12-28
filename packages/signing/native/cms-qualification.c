#include "cms-qualification.h"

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

static void clear_octets(ASN1_OCTET_STRING *value)
{
    static const unsigned char zeros[OC_SEAL_RSA_MAX_BITS / 8] = {0};
    int length = value == NULL ? 0 : ASN1_STRING_length(value);
    if (length > 0 && length <= (int)sizeof(zeros)) {
        /* In pinned OpenSSL 3.5.10, ASN1_STRING_set reuses the allocation
         * when shrinking and writes a NUL after the copied data. Shrink by
         * one to clear the whole original buffer without allocating. */
        ASN1_OCTET_STRING_set(value, zeros, length - 1);
    }
}

static void clear_cms(CMS_ContentInfo *cms)
{
    STACK_OF(CMS_SignerInfo) *signers = cms == NULL ? NULL : CMS_get0_SignerInfos(cms);
    if (sk_CMS_SignerInfo_num(signers) == 1) {
        CMS_SignerInfo *signer = sk_CMS_SignerInfo_value(signers, 0);
        int index = CMS_signed_get_attr_by_NID(signer, NID_pkcs9_messageDigest, -1);
        X509_ATTRIBUTE *attribute = index < 0 ? NULL : CMS_signed_get_attr(signer, index);
        clear_octets(CMS_SignerInfo_get0_signature(signer));
        if (attribute != NULL)
            clear_octets(X509_ATTRIBUTE_get0_data(attribute, 0, V_ASN1_OCTET_STRING, NULL));
    }
    CMS_ContentInfo_free(cms);
}

static int eligible(const struct oc_certificate_bundle *bundle, time_t when,
                    enum oc_pdf_seal_profile profile, const unsigned char *pin, size_t pin_length)
{
    unsigned char fingerprint[OC_SEAL_FINGERPRINT_BYTES];
    int ok = profile == OC_PDF_SEAL_V1 && pin != NULL && pin_length == sizeof(fingerprint) &&
             oc_check_seal_certificate(bundle, when, pin, pin_length, fingerprint);
    OPENSSL_cleanse(fingerprint, sizeof(fingerprint));
    return ok;
}

static CMS_ContentInfo *create_detached_seal(const struct oc_certificate_bundle *bundle,
                                             const unsigned char *digest)
{
    const unsigned int flags = CMS_PARTIAL | CMS_DETACHED | CMS_BINARY;
    CMS_ContentInfo *cms = CMS_sign_ex(NULL, NULL, bundle->chain, NULL, flags, NULL, NULL);
    if (cms != NULL &&
        CMS_add1_signer(cms, bundle->leaf, bundle->key, EVP_sha256(),
                       CMS_CADES | CMS_NOSMIMECAP) != NULL &&
        CMS_final_digest(cms, digest, OC_PDF_SEAL_DIGEST_BYTES, NULL, flags) &&
        matches_profile(cms, bundle, digest))
        return cms;

    clear_cms(cms);
    return NULL;
}

int oc_qualify_detached_seal(const struct oc_certificate_bundle *bundle,
                             time_t verification_time, enum oc_pdf_seal_profile profile,
                             const unsigned char *pin, size_t pin_length,
                             const unsigned char *digest, size_t digest_length,
                             struct oc_detached_seal *output)
{
    CMS_ContentInfo *cms = NULL;
    int ok = 0;

    if (output == NULL || digest == NULL || digest_length != OC_PDF_SEAL_DIGEST_BYTES ||
        !eligible(bundle, verification_time, profile, pin, pin_length))
        goto done;

    cms = create_detached_seal(bundle, digest);
    if (cms == NULL)
        goto done;
    int der_length = i2d_CMS_ContentInfo(cms, NULL);
    if (der_length <= 0 || der_length > OC_PDF_SEAL_DER_CAPACITY)
        goto done;

    OPENSSL_cleanse(output, sizeof(*output));
    unsigned char *der = output->der;
    if (i2d_CMS_ContentInfo(cms, &der) != der_length || der != output->der + der_length)
        goto done;

    output->length = (size_t)der_length;
    ok = 1;

done:
    if (!ok && output != NULL)
        OPENSSL_cleanse(output, sizeof(*output));
    clear_cms(cms);
    ERR_clear_error();
    return ok;
}

static int longest_signing_time_size(CMS_ContentInfo *cms)
{
    /* Use the widest canonical signingTime as a sizing specimen after finalization.
     * This changes the private object's attributes without issuing another signature. */
    static const char generalized_time[] = "20500101000000Z";
    CMS_SignerInfo *signer = sk_CMS_SignerInfo_value(CMS_get0_SignerInfos(cms), 0);
    int index = CMS_signed_get_attr_by_NID(signer, NID_pkcs9_signingTime, -1);
    X509_ATTRIBUTE *time = CMS_signed_delete_attr(signer, index);
    if (time == NULL)
        return 0;
    X509_ATTRIBUTE_free(time);

    if (!CMS_signed_add1_attr_by_NID(signer, NID_pkcs9_signingTime, V_ASN1_GENERALIZEDTIME,
                                     generalized_time, sizeof(generalized_time) - 1))
        return 0;
    return i2d_CMS_ContentInfo(cms, NULL);
}

int oc_qualify_inspected_seal_capacity(const struct oc_certificate_bundle *bundle,
                                       time_t evaluation_time, enum oc_pdf_seal_profile profile,
                                       const unsigned char *pin, size_t pin_length,
                                       size_t *upper_bound, struct oc_seal_path *path)
{
    static const char qualification_input[] = "OpenCharter document-seal capacity qualification v1";
    struct oc_seal_path ordered;
    unsigned char fingerprint[OC_SEAL_FINGERPRINT_BYTES];
    unsigned char digest[OC_PDF_SEAL_DIGEST_BYTES];
    unsigned int digest_length;
    CMS_ContentInfo *cms = NULL;
    int ok = 0;

    if (path != NULL)
        *path = (struct oc_seal_path){0};
    if (upper_bound != NULL)
        *upper_bound = 0;
    if (upper_bound == NULL || profile != OC_PDF_SEAL_V1 ||
        pin == NULL || pin_length != OC_SEAL_FINGERPRINT_BYTES ||
        !oc_check_seal_certificate_path(bundle, evaluation_time, pin, pin_length,
                                        fingerprint, &ordered) ||
        !EVP_Digest(qualification_input, sizeof(qualification_input) - 1,
                    digest, &digest_length, EVP_sha256(), NULL) || digest_length != sizeof(digest))
        goto done;

    cms = create_detached_seal(bundle, digest);
    if (cms == NULL)
        goto done;
    int original_size = i2d_CMS_ContentInfo(cms, NULL);
    int lifetime_size = longest_signing_time_size(cms);
    if (original_size <= 0 || lifetime_size < original_size || lifetime_size > OC_PDF_SEAL_DER_CAPACITY)
        goto done;

    *upper_bound = (size_t)lifetime_size;
    if (path != NULL)
        *path = ordered;
    ok = 1;

done:
    clear_cms(cms);
    OPENSSL_cleanse(digest, sizeof(digest));
    OPENSSL_cleanse(fingerprint, sizeof(fingerprint));
    ERR_clear_error();
    return ok;
}

int oc_qualify_seal_capacity(const unsigned char *data, size_t length,
                             const char *password, size_t password_length,
                             time_t evaluation_time, enum oc_pdf_seal_profile profile,
                             const unsigned char *pin, size_t pin_length,
                             size_t *upper_bound)
{
    struct oc_certificate_bundle bundle = {0};
    if (upper_bound != NULL)
        *upper_bound = 0;
    int ok = upper_bound != NULL && profile == OC_PDF_SEAL_V1 &&
             pin != NULL && pin_length == OC_SEAL_FINGERPRINT_BYTES &&
             oc_inspect_bundle(data, length, password, password_length, &bundle) &&
             oc_qualify_inspected_seal_capacity(&bundle, evaluation_time, profile, pin,
                                                pin_length, upper_bound, NULL);
    oc_certificate_bundle_clear(&bundle);
    ERR_clear_error();
    return ok;
}
