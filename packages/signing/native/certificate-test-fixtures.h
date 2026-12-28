/* Disposable test fixtures for the qualified native certificate checks. */
#ifndef OPENCHARTER_CERTIFICATE_TEST_FIXTURES_H
#define OPENCHARTER_CERTIFICATE_TEST_FIXTURES_H

#include "bundle-inspection.h"

#include <openssl/x509v3.h>

#define CHECK_TIME ((time_t)1900000000)
#define CERT_BEFORE (CHECK_TIME - 86400)
#define CERT_AFTER (CHECK_TIME + 86400)

enum profile {
    LEAF, CA, CA_ZERO_PATH, WRONG_USAGE, WRONG_CRITICALITY,
    DUPLICATE_USAGE, TRAILING_USAGE, OTHER_EXTENSION, UNKNOWN_CRITICAL, LEGACY_SIGNATURE
};

static int add_extension(X509 *cert, X509V3_CTX *ctx, int nid, const char *value)
{
    X509_EXTENSION *extension = X509V3_EXT_nconf_nid(NULL, ctx, nid, value);
    int ok = extension != NULL && X509_add_ext(cert, extension, -1);
    X509_EXTENSION_free(extension);
    return ok;
}

static int add_extensions(X509 *cert, X509 *issuer, enum profile profile)
{
    X509V3_CTX context;
    X509V3_set_ctx(&context, issuer == NULL ? cert : issuer, cert, NULL, NULL, 0);
    int ca = profile == CA || profile == CA_ZERO_PATH;
    const char *constraints = ca ? "critical,CA:TRUE" : "critical,CA:FALSE";
    const char *usage = ca ? "critical,keyCertSign,cRLSign" : "critical,digitalSignature";
    if (profile == CA_ZERO_PATH)
        constraints = "critical,CA:TRUE,pathlen:0";
    if (profile == WRONG_USAGE)
        usage = "critical,keyEncipherment";
    if (profile == WRONG_CRITICALITY)
        usage = "digitalSignature";

    if (!add_extension(cert, &context, NID_basic_constraints, constraints) ||
        !add_extension(cert, &context, NID_key_usage, usage) ||
        !add_extension(cert, &context, NID_subject_key_identifier, "hash") ||
        (issuer != NULL &&
         !add_extension(cert, &context, NID_authority_key_identifier, "keyid:always")))
        return 0;

    if (profile == DUPLICATE_USAGE)
        return add_extension(cert, &context, NID_key_usage, usage);
    if (profile == OTHER_EXTENSION)
        return add_extension(cert, &context, NID_ext_key_usage, "serverAuth");
    if (profile == UNKNOWN_CRITICAL)
        return add_extension(cert, &context, NID_netscape_cert_type, "critical,server");
    if (profile == TRAILING_USAGE) {
        const unsigned char trailing[] = {0x03, 0x02, 0x07, 0x80, 0x00};
        X509_EXTENSION *key_usage = X509_get_ext(cert, X509_get_ext_by_NID(cert, NID_key_usage, -1));
        return ASN1_OCTET_STRING_set(X509_EXTENSION_get_data(key_usage), trailing, sizeof(trailing));
    }
    return 1;
}

static X509 *certificate(EVP_PKEY *key, const char *name, int serial, X509 *issuer,
                         EVP_PKEY *signer, enum profile profile, time_t before, time_t after)
{
    X509 *cert = X509_new();
    X509_NAME *subject = cert == NULL ? NULL : X509_get_subject_name(cert);
    const EVP_MD *digest = profile == LEGACY_SIGNATURE ? EVP_sha1() : EVP_sha256();
    if (subject != NULL && X509_set_version(cert, X509_VERSION_3) &&
        ASN1_INTEGER_set(X509_get_serialNumber(cert), serial) &&
        ASN1_TIME_set(X509_getm_notBefore(cert), before) != NULL &&
        ASN1_TIME_set(X509_getm_notAfter(cert), after) != NULL &&
        X509_NAME_add_entry_by_txt(subject, "CN", MBSTRING_ASC,
                                   (const unsigned char *)name, -1, -1, 0) &&
        X509_set_issuer_name(cert, issuer == NULL ? subject : X509_get_subject_name(issuer)) &&
        X509_set_pubkey(cert, key) && add_extensions(cert, issuer, profile) &&
        X509_sign(cert, signer, digest) > 0)
        return cert;
    X509_free(cert);
    return NULL;
}

static int protected_fixture(const char *password, EVP_PKEY *key, X509 *leaf,
                             X509 *const *issuers, int count, unsigned char **data)
{
    STACK_OF(X509) *chain = sk_X509_new_null();
    PKCS12 *encrypted = NULL;
    int length = 0;
    if (leaf == NULL || chain == NULL)
        goto done;
    for (int i = 0; i < count; i++) {
        if (issuers[i] == NULL || !sk_X509_push(chain, issuers[i]))
            goto done;
    }

    encrypted = PKCS12_create(password, NULL, key, leaf, chain, NID_aes_256_cbc,
                              NID_aes_256_cbc, 100000, 100000, 0);
    if (encrypted != NULL)
        length = i2d_PKCS12(encrypted, data);

done:
    PKCS12_free(encrypted);
    sk_X509_free(chain);
    return length;
}

static inline int bundle_from_fixture(const char *password, EVP_PKEY *key, X509 *leaf,
                                      X509 *const *issuers, int count,
                                      struct oc_certificate_bundle *result)
{
    unsigned char *data = NULL;
    int length = protected_fixture(password, key, leaf, issuers, count, &data);
    int ok = length > 0 && oc_inspect_bundle(data, (size_t)length, password,
                                             OC_BUNDLE_PASSWORD_BYTES, result);
    OPENSSL_clear_free(data, length > 0 ? (size_t)length : 0);
    return ok;
}

#endif
