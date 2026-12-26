/* Disposable certificates and bundles for the qualified native policy. */
#include "certificate-policy.c"

#include <stdio.h>
#include <string.h>

#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/params.h>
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

static EVP_PKEY *inconsistent_key(EVP_PKEY *original)
{
    EVP_PKEY *key = NULL;
    OSSL_PARAM *parameters = NULL;
    EVP_PKEY_CTX *context = EVP_PKEY_CTX_new_from_name(NULL, "RSA", NULL);
    BIGNUM *bad_crt = BN_new();
    if (context != NULL && bad_crt != NULL && BN_one(bad_crt) &&
        EVP_PKEY_todata(original, EVP_PKEY_KEYPAIR, &parameters) == 1) {
        OSSL_PARAM *crt = OSSL_PARAM_locate(parameters, OSSL_PKEY_PARAM_RSA_EXPONENT1);
        if (crt != NULL && OSSL_PARAM_set_BN(crt, bad_crt) &&
            EVP_PKEY_fromdata_init(context) == 1 &&
            EVP_PKEY_fromdata(context, &key, EVP_PKEY_KEYPAIR, parameters) != 1) {
            EVP_PKEY_free(key);
            key = NULL;
        }
    }

    if (parameters != NULL) {
        for (OSSL_PARAM *param = parameters; param->key != NULL; param++)
            OPENSSL_cleanse(param->data, param->data_size);
        OSSL_PARAM_free(parameters);
    }
    BN_clear_free(bad_crt);
    EVP_PKEY_CTX_free(context);
    return key;
}

static int bundle_from_fixture(const char *password, EVP_PKEY *key, X509 *leaf,
                               X509 *const *issuers, int count,
                               struct oc_certificate_bundle *result)
{
    STACK_OF(X509) *chain = sk_X509_new_null();
    PKCS12 *encrypted = NULL;
    unsigned char *data = NULL;
    int length = 0, ok = 0;
    if (leaf == NULL || chain == NULL)
        goto done;
    for (int i = 0; i < count; i++) {
        if (issuers[i] == NULL || !sk_X509_push(chain, issuers[i]))
            goto done;
    }

    encrypted = PKCS12_create(password, NULL, key, leaf, chain, NID_aes_256_cbc,
                              NID_aes_256_cbc, 100000, 100000, 0);
    if (encrypted != NULL)
        length = i2d_PKCS12(encrypted, &data);
    ok = length > 0 && oc_inspect_bundle(data, (size_t)length, password,
                                         OC_BUNDLE_PASSWORD_BYTES, result);

done:
    OPENSSL_clear_free(data, length > 0 ? (size_t)length : 0);
    PKCS12_free(encrypted);
    sk_X509_free(chain);
    return ok;
}

static int outcome(const struct oc_certificate_bundle *bundle, time_t when,
                   const unsigned char *pin, size_t pin_length, int allowed)
{
    unsigned char result[OC_SEAL_FINGERPRINT_BYTES], reference[OC_SEAL_FINGERPRINT_BYTES] = {0};
    unsigned int reference_length = 0;
    unsigned char *der = NULL;
    memset(result, 0xff, sizeof(result));

    int value = oc_check_seal_certificate(bundle, when, pin, pin_length, result);
    int ok = value == allowed && ERR_peek_error() == 0;
    if (allowed) {
        int length = i2d_X509(bundle->leaf, &der);
        ok = ok && length > 0 &&
             EVP_Digest(der, (size_t)length, reference, &reference_length, EVP_sha256(), NULL) &&
             reference_length == sizeof(reference);
    }
    OPENSSL_free(der);
    return ok && memcmp(result, reference, sizeof(result)) == 0;
}

static int fixture_outcome(const char *password, EVP_PKEY *key, X509 *leaf,
                           X509 *const *chain, int count, int allowed)
{
    struct oc_certificate_bundle bundle = {0};
    int ok = bundle_from_fixture(password, key, leaf, chain, count, &bundle) &&
             outcome(&bundle, CHECK_TIME, NULL, 0, allowed);
    oc_certificate_bundle_clear(&bundle);
    return ok;
}

int main(void)
{
    const char *failure = "synthetic input setup";
    char password[OC_BUNDLE_PASSWORD_BYTES + 2] = {0};
    EVP_PKEY *seal_key = NULL, *replacement_key = NULL, *ca_key = NULL, *root_key = NULL;
    EVP_PKEY *bad_key = NULL;
    X509 *local = NULL, *leaf = NULL, *ca = NULL, *root = NULL, *control = NULL;
    struct oc_certificate_bundle selected = {0};
    unsigned char pin[OC_SEAL_FINGERPRINT_BYTES];
    if (!OPENSSL_init_crypto(OPENSSL_INIT_NO_LOAD_CONFIG, NULL) ||
        fgets(password, sizeof(password), stdin) == NULL ||
        strlen(password) != OC_BUNDLE_PASSWORD_BYTES + 1 ||
        password[OC_BUNDLE_PASSWORD_BYTES] != '\n' || fgetc(stdin) != EOF || ferror(stdin))
        goto done;
    password[OC_BUNDLE_PASSWORD_BYTES] = '\0';

    seal_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)3072);
    replacement_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)4096);
    ca_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)2048);
    root_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)2048);
    if (seal_key == NULL || replacement_key == NULL || ca_key == NULL || root_key == NULL)
        goto done;
    local = certificate(seal_key, "Local control", 1, NULL, seal_key, LEAF,
                        CERT_BEFORE, CERT_AFTER);
    root = certificate(root_key, "Root control", 2, NULL, root_key, CA,
                       CERT_BEFORE, CERT_AFTER);
    if (local == NULL || root == NULL)
        goto done;
    ca = certificate(ca_key, "Issuer control", 3, root, root_key, CA, CERT_BEFORE, CERT_AFTER);
    if (ca == NULL)
        goto done;
    leaf = certificate(replacement_key, "Replacement control", 4, ca, ca_key, LEAF,
                       CERT_BEFORE, CERT_AFTER);
    if (leaf == NULL)
        goto done;

    failure = "local profile, validity interval and fingerprint";
    if (!bundle_from_fixture(password, seal_key, local, NULL, 0, &selected) ||
        !outcome(&selected, CERT_BEFORE, NULL, 0, 1) ||
        !outcome(&selected, CERT_BEFORE - 1, NULL, 0, 0) ||
        !outcome(&selected, CERT_AFTER, NULL, 0, 0) ||
        !outcome(&selected, CERT_AFTER + 1, NULL, 0, 0) ||
        !oc_check_seal_certificate(&selected, CHECK_TIME, NULL, 0, pin) ||
        !outcome(&selected, CHECK_TIME, pin, sizeof(pin), 1) ||
        !outcome(&selected, CHECK_TIME, pin, sizeof(pin) - 1, 0))
        goto done;

    failure = "wrong private key";
    EVP_PKEY *selected_key = selected.key;
    selected.key = replacement_key;
    int denies_wrong_key = outcome(&selected, CHECK_TIME, NULL, 0, 0);
    selected.key = selected_key;
    if (!denies_wrong_key)
        goto done;

    failure = "inconsistent private key";
    bad_key = inconsistent_key(seal_key);
    if (bad_key == NULL || X509_check_private_key(local, bad_key) != 1 ||
        !fixture_outcome(password, bad_key, local, NULL, 0, 0))
        goto done;
    oc_certificate_bundle_clear(&selected);

    /* Put the root first in the bundle to exercise order-independent input. */
    X509 *chain[] = {root, ca, NULL};
    failure = "replacement profile and substituted fingerprint";
    if (!bundle_from_fixture(password, replacement_key, leaf, chain, 2, &selected) ||
        !outcome(&selected, CHECK_TIME, NULL, 0, 1) ||
        !outcome(&selected, CHECK_TIME, pin, sizeof(pin), 0) ||
        !oc_check_seal_certificate(&selected, CHECK_TIME, NULL, 0, pin) ||
        !outcome(&selected, CHECK_TIME, pin, sizeof(pin), 1))
        goto done;

    failure = "different leaf with the same key";
    control = certificate(replacement_key, "Reissued control", 12, ca, ca_key, LEAF,
                          CERT_BEFORE, CERT_AFTER);
    oc_certificate_bundle_clear(&selected);
    if (!bundle_from_fixture(password, replacement_key, control, chain, 2, &selected) ||
        !outcome(&selected, CHECK_TIME, NULL, 0, 1) ||
        !outcome(&selected, CHECK_TIME, pin, sizeof(pin), 0))
        goto done;
    X509_free(control);
    control = NULL;

    failure = "missing issuer or terminal CA";
    if (!fixture_outcome(password, replacement_key, leaf, NULL, 0, 0) ||
        !fixture_outcome(password, replacement_key, leaf, chain, 1, 0) ||
        !fixture_outcome(password, replacement_key, leaf, chain + 1, 1, 0))
        goto done;

    failure = "weak RSA key";
    control = certificate(ca_key, "Weak control", 5, NULL, ca_key, LEAF,
                          CERT_BEFORE, CERT_AFTER);
    if (!fixture_outcome(password, ca_key, control, NULL, 0, 0))
        goto done;
    X509_free(control);
    control = NULL;

    const struct { enum profile profile; const char *label; } rejected_leaves[] = {
        {CA, "CA leaf"},
        {WRONG_USAGE, "wrong leaf key usage"},
        {WRONG_CRITICALITY, "noncritical leaf key usage"},
        {TRAILING_USAGE, "trailing extension data"},
        {LEGACY_SIGNATURE, "unsupported signature algorithm"},
    };
    for (size_t i = 0; i < sizeof(rejected_leaves) / sizeof(rejected_leaves[0]); i++) {
        failure = rejected_leaves[i].label;
        control = certificate(replacement_key, "Denied leaf control", 6, ca, ca_key,
                              rejected_leaves[i].profile, CERT_BEFORE, CERT_AFTER);
        if (!fixture_outcome(password, replacement_key, control, chain, 2, 0))
            goto done;
        X509_free(control);
        control = NULL;
    }

    /* OpenSSL's path checks can also reject these extensions. Test the seal
     * allowlist and duplicate check directly as well as through bundle policy. */
    const struct { enum profile profile; const char *label; } rejected_extensions[] = {
        {DUPLICATE_USAGE, "duplicate extension"},
        {OTHER_EXTENSION, "unsupported noncritical extension"},
        {UNKNOWN_CRITICAL, "unsupported critical extension"},
    };
    for (size_t i = 0; i < sizeof(rejected_extensions) / sizeof(rejected_extensions[0]); i++) {
        failure = rejected_extensions[i].label;
        control = certificate(seal_key, "Denied extension control", 13, NULL, seal_key,
                              rejected_extensions[i].profile, CERT_BEFORE, CERT_AFTER);
        if (control == NULL || X509_get_ext_count(control) != 4 || valid_extensions(control, 0) ||
            !fixture_outcome(password, seal_key, control, NULL, 0, 0))
            goto done;
        X509_free(control);
        control = NULL;
    }

    failure = "incorrect issuer signature";
    control = certificate(replacement_key, "Incorrect signature control", 7, ca, root_key, LEAF,
                          CERT_BEFORE, CERT_AFTER);
    if (!fixture_outcome(password, replacement_key, control, chain, 2, 0))
        goto done;
    X509_free(control);
    control = NULL;

    failure = "ambiguous issuer";
    control = certificate(root_key, "Issuer control", 8, root, root_key, CA,
                          CERT_BEFORE, CERT_AFTER);
    chain[2] = control;
    if (!fixture_outcome(password, replacement_key, leaf, chain, 3, 0))
        goto done;
    X509_free(control);
    control = NULL;

    failure = "unused certificate";
    control = certificate(ca_key, "Unrelated control", 9, NULL, ca_key, CA,
                          CERT_BEFORE, CERT_AFTER);
    chain[2] = control;
    if (!fixture_outcome(password, replacement_key, leaf, chain, 3, 0))
        goto done;
    X509_free(control);
    control = NULL;

    const struct {
        enum profile profile;
        time_t expires;
        EVP_PKEY *signer;
        const char *label;
    } rejected_roots[] = {
        {CA_ZERO_PATH, CERT_AFTER, root_key, "root path length"},
        {CA, CHECK_TIME, root_key, "expired root"},
        {CA, CERT_AFTER, ca_key, "incorrect root self-signature"},
    };
    for (size_t i = 0; i < sizeof(rejected_roots) / sizeof(rejected_roots[0]); i++) {
        failure = rejected_roots[i].label;
        control = certificate(root_key, "Root control", 10, NULL, rejected_roots[i].signer,
                              rejected_roots[i].profile, CERT_BEFORE, rejected_roots[i].expires);
        chain[0] = control;
        if (!fixture_outcome(password, replacement_key, leaf, chain, 2, 0))
            goto done;
        X509_free(control);
        control = NULL;
    }

    failure = "issuer CA constraints";
    control = certificate(ca_key, "Issuer control", 11, root, root_key, LEAF,
                          CERT_BEFORE, CERT_AFTER);
    chain[0] = root;
    chain[1] = control;
    if (!fixture_outcome(password, replacement_key, leaf, chain, 2, 0))
        goto done;

    failure = NULL;

done:
    OPENSSL_cleanse(password, sizeof(password));
    oc_certificate_bundle_clear(&selected);
    X509_free(control);
    X509_free(leaf);
    X509_free(ca);
    X509_free(root);
    X509_free(local);
    EVP_PKEY_free(bad_key);
    EVP_PKEY_free(root_key);
    EVP_PKEY_free(ca_key);
    EVP_PKEY_free(replacement_key);
    EVP_PKEY_free(seal_key);
    ERR_clear_error();

    if (failure != NULL) {
        fprintf(stderr, "Seal certificate policy control failed (%s).\n", failure);
        return 1;
    }
    puts("Seal certificate policy controls passed.");
    return 0;
}
