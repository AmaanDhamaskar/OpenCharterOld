/* Synthetic controls for the statically linked bundle inspector. */
#include "bundle-inspection.h"

#include <stdio.h>
#include <string.h>

#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/rand.h>
#include <openssl/rsa.h>

enum shape {
    REPLACEMENT, EXTRA_KEY, UNPROTECTED_KEY, AMBIGUOUS_LEAF, DUPLICATE_LEAF, MISSING_LEAF,
    UNSUPPORTED_SAFE, UNKNOWN_BAG, NESTED_BAG, EXTRA_SAFE, KEY_TRAILING,
    MAC_TOO_HIGH, KEY_TOO_HIGH, CERT_TOO_HIGH, WEAK_WORK, NO_MAC, WRONG_CIPHER, WRONG_MAC_ALGORITHM,
    KEY_PARAMETERS_ABSENT, KEY_PARAMETERS_OBJECT
};

struct materials {
    EVP_PKEY *key;
    EVP_PKEY *issuer_key;
    X509 *issuer;
    X509 *leaf;
    X509 *other_leaf;
};

/* The hosted test links with --wrap so rejection can assert import was never reached. */
static int import_calls;

int __real_PKCS12_parse(PKCS12 *bundle, const char *pass, EVP_PKEY **key,
                        X509 **leaf, STACK_OF(X509) **chain);

int __wrap_PKCS12_parse(PKCS12 *bundle, const char *pass, EVP_PKEY **key,
                        X509 **leaf, STACK_OF(X509) **chain)
{
    import_calls++;
    return __real_PKCS12_parse(bundle, pass, key, leaf, chain);
}

static X509 *certificate(EVP_PKEY *key, const char *name, int serial, const X509 *issuer,
                         EVP_PKEY *signer)
{
    X509 *cert = X509_new();
    X509_NAME *subject = cert == NULL ? NULL : X509_get_subject_name(cert);
    if (subject != NULL && X509_set_version(cert, 2) &&
        ASN1_INTEGER_set(X509_get_serialNumber(cert), serial) &&
        X509_gmtime_adj(X509_getm_notBefore(cert), 0) != NULL &&
        X509_gmtime_adj(X509_getm_notAfter(cert), 86400) != NULL &&
        X509_NAME_add_entry_by_txt(subject, "CN", MBSTRING_ASC,
                                   (const unsigned char *)name, -1, -1, 0) &&
        X509_set_issuer_name(cert, issuer == NULL ? subject : X509_get_subject_name(issuer)) &&
        X509_set_pubkey(cert, key) && X509_sign(cert, signer, EVP_sha256()) > 0)
        return cert;
    X509_free(cert);
    return NULL;
}

static int append_byte(ASN1_OCTET_STRING *octets)
{
    unsigned char data[8192] = {0};
    int length = ASN1_STRING_length(octets);
    if (length <= 0 || (size_t)length >= sizeof(data))
        return 0;
    memcpy(data, ASN1_STRING_get0_data(octets), length);
    return ASN1_OCTET_STRING_set(octets, data, length + 1);
}

static PKCS12_SAFEBAG *key_bag(STACK_OF(PKCS12_SAFEBAG) **bags, EVP_PKEY *key,
                               int iterations, const char *pass, enum shape shape)
{
    if (shape != KEY_PARAMETERS_ABSENT && shape != KEY_PARAMETERS_OBJECT)
        return PKCS12_add_key(bags, key, 0, iterations,
                              shape == UNPROTECTED_KEY ? -1 : NID_aes_256_cbc, pass);

    *bags = sk_PKCS12_SAFEBAG_new_null();
    PKCS8_PRIV_KEY_INFO *info = EVP_PKEY2PKCS8(key);
    PKCS12_SAFEBAG *bag = NULL;
    int type = shape == KEY_PARAMETERS_ABSENT ? V_ASN1_UNDEF : V_ASN1_OBJECT;
    ASN1_OBJECT *parameter = shape == KEY_PARAMETERS_OBJECT ? OBJ_nid2obj(NID_sha256) : NULL;
    if (*bags != NULL && info != NULL &&
        PKCS8_pkey_set0(info, OBJ_nid2obj(NID_rsaEncryption), -1, type, parameter, NULL, 0)) {
        bag = PKCS12_SAFEBAG_create_pkcs8_encrypt(NID_aes_256_cbc, pass, -1, NULL, 0,
                                                  iterations, info);
        if (bag != NULL && !sk_PKCS12_SAFEBAG_push(*bags, bag)) {
            PKCS12_SAFEBAG_free(bag);
            bag = NULL;
        }
    }
    PKCS8_PRIV_KEY_INFO_free(info);
    return bag;
}

static PKCS12 *replacement(const struct materials *m, const char *pass, enum shape shape)
{
    STACK_OF(PKCS12_SAFEBAG) *bags = NULL;
    STACK_OF(PKCS7) *safes = sk_PKCS7_new_null();
    PKCS7 *safe = NULL;
    PKCS12 *bundle = NULL;
    PKCS12_SAFEBAG *bag;
    int standard = 120000, excessive = 300001;
    int mac_iterations = shape == MAC_TOO_HIGH ? excessive : standard;
    int cert_iterations = shape == CERT_TOO_HIGH ? excessive : standard;
    int key_iterations = shape == KEY_TOO_HIGH ? excessive : standard;
    if (shape == WEAK_WORK)
        mac_iterations = 2048;

    if (safes == NULL || PKCS12_add_cert(&bags, m->issuer) == NULL)
        goto done;
    if (shape != MISSING_LEAF && PKCS12_add_cert(&bags, m->leaf) == NULL)
        goto done;
    if (shape == AMBIGUOUS_LEAF && PKCS12_add_cert(&bags, m->other_leaf) == NULL)
        goto done;
    if (shape == DUPLICATE_LEAF && PKCS12_add_cert(&bags, m->leaf) == NULL)
        goto done;
    if (shape == UNKNOWN_BAG &&
        PKCS12_add_secret(&bags, NID_localKeyID, (const unsigned char *)"control", 7) == NULL)
        goto done;

    if (shape == UNSUPPORTED_SAFE) {
        safe = PKCS7_new();
        if (safe == NULL || !PKCS7_set_type(safe, NID_pkcs7_signed) ||
            !PKCS7_content_new(safe, NID_pkcs7_data) || !sk_PKCS7_push(safes, safe))
            goto done;
        safe = NULL;
    } else {
        int cipher = shape == WRONG_CIPHER ? NID_aes_128_cbc : NID_aes_256_cbc;
        if (!PKCS12_add_safe(&safes, bags, cipher, cert_iterations, pass))
            goto done;
    }
    if (shape == EXTRA_SAFE && !PKCS12_add_safe(&safes, bags, NID_aes_256_cbc, standard, pass))
        goto done;
    sk_PKCS12_SAFEBAG_pop_free(bags, PKCS12_SAFEBAG_free);
    bags = NULL;

    bag = key_bag(&bags, m->key, key_iterations, pass, shape);
    if (bag == NULL || !PKCS12_add_friendlyname_utf8(bag, "Disposable replacement", -1))
        goto done;
    if (shape == EXTRA_KEY &&
        PKCS12_add_key(&bags, m->issuer_key, 0, standard, NID_aes_256_cbc, pass) == NULL)
        goto done;

    /* SafeContents containing a single safeContentsBag with empty contents. */
    static const unsigned char nested_bag[] = {
        0x30, 0x13, 0x30, 0x11, 0x06, 0x0b, 0x2a, 0x86, 0x48, 0x86, 0xf7,
        0x0d, 0x01, 0x0c, 0x0a, 0x01, 0x06, 0xa0, 0x02, 0x30, 0x00,
    };
    safe = PKCS12_pack_p7data(bags);
    if (safe == NULL || (shape == KEY_TRAILING && !append_byte(safe->d.data)) ||
        (shape == NESTED_BAG &&
         !ASN1_OCTET_STRING_set(safe->d.data, nested_bag, sizeof(nested_bag))) ||
        !sk_PKCS7_push(safes, safe))
        goto done;
    safe = NULL;
    bundle = PKCS12_add_safes(safes, NID_pkcs7_data);
    const EVP_MD *digest = shape == WRONG_MAC_ALGORITHM ? EVP_sha512() : EVP_sha256();
    if (bundle != NULL && shape != NO_MAC &&
        !PKCS12_set_mac(bundle, pass, -1, NULL, 16, mac_iterations, digest)) {
        PKCS12_free(bundle);
        bundle = NULL;
    }

done:
    sk_PKCS12_SAFEBAG_pop_free(bags, PKCS12_SAFEBAG_free);
    sk_PKCS7_pop_free(safes, PKCS7_free);
    PKCS7_free(safe);
    return bundle;
}

static int inspect(const unsigned char *data, size_t length, const char *pass, const X509 *leaf)
{
    struct oc_certificate_bundle result = {0};
    int expected = leaf != NULL;
    int previous_imports = import_calls;
    int status = oc_inspect_bundle(data, length, pass, OC_BUNDLE_PASSWORD_BYTES, &result);
    int ok = status == expected && ERR_peek_error() == 0;
    if (expected)
        ok = ok && import_calls == previous_imports + 1 &&
             result.leaf != NULL && X509_cmp(result.leaf, leaf) == 0 &&
             result.key != NULL && sk_X509_num(result.chain) == 1;
    else
        ok = ok && result.leaf == NULL && result.key == NULL && result.chain == NULL;
    oc_certificate_bundle_clear(&result);
    return ok;
}

static int alter_mac(const PKCS12 *bundle, unsigned char *data, int length)
{
    const ASN1_OCTET_STRING *digest;
    PKCS12_get0_mac(&digest, NULL, NULL, NULL, bundle);
    int size = ASN1_STRING_length(digest);
    for (int i = 0; i <= length - size; i++) {
        if (memcmp(data + i, ASN1_STRING_get0_data(digest), size) == 0) {
            data[i] ^= 1;
            return 1;
        }
    }
    return 0;
}

static const char *input_controls(const struct materials *m, const char *pass)
{
    unsigned char data[OC_BUNDLE_MAX_BYTES + 1] = {0}, *cursor = data;
    char wrong[OC_BUNDLE_PASSWORD_BYTES + 1];
    memcpy(wrong, pass, sizeof(wrong));
    wrong[0] = wrong[0] == '0' ? '1' : '0';
    PKCS12 *bundle = replacement(m, pass, REPLACEMENT);
    int size = bundle == NULL ? 0 : i2d_PKCS12(bundle, NULL);
    const char *failure = NULL;
    if (size <= 0 || size >= OC_BUNDLE_MAX_BYTES || i2d_PKCS12(bundle, &cursor) != size ||
        !inspect(data, size, pass, m->leaf))
        failure = "independently prepared replacement";
    else if (!inspect(data, size, wrong, NULL))
        failure = "incorrect password";
    else if (!inspect(data, size - 1, pass, NULL))
        failure = "truncated encoding";
    else if (!inspect(data, size + 1, pass, NULL))
        failure = "trailing file bytes";
    else if (!inspect(data, sizeof(data), pass, NULL))
        failure = "oversized bundle";
    else if (!alter_mac(bundle, data, size) || !inspect(data, size, pass, NULL))
        failure = "altered MAC";

    OPENSSL_cleanse(wrong, sizeof(wrong));
    OPENSSL_cleanse(data, sizeof(data));
    PKCS12_free(bundle);
    return failure;
}

static int inspect_replacement(const struct materials *m, const char *pass, enum shape shape)
{
    unsigned char *data = NULL;
    PKCS12 *bundle = replacement(m, pass, shape);
    int size = bundle == NULL ? 0 : i2d_PKCS12(bundle, &data);
    int ok = size > 0 && inspect(data, size, pass, NULL);
    OPENSSL_clear_free(data, size > 0 ? (size_t)size : 0);
    PKCS12_free(bundle);
    return ok;
}

static int rejects_before_import(const struct materials *m, const char *pass, enum shape shape)
{
    int previous_imports = import_calls;
    return inspect_replacement(m, pass, shape) && import_calls == previous_imports;
}

static int unsupported_key(const struct materials *m, const char *pass, int bits, int primes)
{
    struct materials control = {.issuer_key = m->issuer_key, .issuer = m->issuer};
    EVP_PKEY_CTX *context = EVP_PKEY_CTX_new_from_name(NULL, "RSA", NULL);
    int ok = 0;
    if (context == NULL || EVP_PKEY_keygen_init(context) <= 0 ||
        EVP_PKEY_CTX_set_rsa_keygen_bits(context, bits) <= 0 ||
        EVP_PKEY_CTX_set_rsa_keygen_primes(context, primes) <= 0 ||
        EVP_PKEY_keygen(context, &control.key) <= 0 || EVP_PKEY_get_bits(control.key) != bits)
        goto done;

    control.leaf = certificate(control.key, "Disposable unsupported key", 4, m->issuer,
                               m->issuer_key);
    ok = control.leaf != NULL && rejects_before_import(&control, pass, REPLACEMENT);

done:
    X509_free(control.leaf);
    EVP_PKEY_free(control.key);
    EVP_PKEY_CTX_free(context);
    return ok;
}

int main(void)
{
    const struct { enum shape shape; const char *label; } controls[] = {
        {EXTRA_KEY, "multiple private keys"},
        {UNPROTECTED_KEY, "unprotected private key"},
        {AMBIGUOUS_LEAF, "two different matching certificates"},
        {DUPLICATE_LEAF, "duplicate leaf certificate"},
        {MISSING_LEAF, "no matching certificate"},
        {UNSUPPORTED_SAFE, "unsupported signed safe"},
        {UNKNOWN_BAG, "unsupported secret bag"},
        {NESTED_BAG, "nested safe contents bag"},
        {EXTRA_SAFE, "extra safe"},
        {KEY_TRAILING, "trailing bytes in the key safe"},
        {MAC_TOO_HIGH, "excessive MAC work factor"},
        {KEY_TOO_HIGH, "excessive key work factor"},
        {CERT_TOO_HIGH, "excessive certificate work factor"},
        {WEAK_WORK, "weak MAC work factor"},
        {NO_MAC, "missing MAC"},
        {WRONG_CIPHER, "unsupported cipher"},
        {WRONG_MAC_ALGORITHM, "unsupported MAC digest"},
    };
    const char *failure = "synthetic material generation";
    struct materials m = {0};
    unsigned char entropy[32];
    char pass[OC_BUNDLE_PASSWORD_BYTES + 1] = {0};
    if (!OPENSSL_init_crypto(OPENSSL_INIT_NO_LOAD_CONFIG, NULL) ||
        RAND_bytes(entropy, sizeof(entropy)) != 1)
        goto done;
    for (size_t i = 0; i < sizeof(entropy); i++) {
        pass[i * 2] = "0123456789abcdef"[entropy[i] >> 4];
        pass[i * 2 + 1] = "0123456789abcdef"[entropy[i] & 15];
    }
    m.key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)4096);
    m.issuer_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)3072);
    if (m.key == NULL || m.issuer_key == NULL)
        goto done;
    m.issuer = certificate(m.issuer_key, "Disposable issuer", 1, NULL, m.issuer_key);
    if (m.issuer == NULL)
        goto done;
    m.leaf = certificate(m.key, "Disposable replacement", 2, m.issuer, m.issuer_key);
    m.other_leaf = certificate(m.key, "Disposable alternate leaf", 3, m.issuer, m.issuer_key);
    if (m.leaf == NULL || m.other_leaf == NULL)
        goto done;

    failure = input_controls(&m, pass);
    for (size_t i = 0; failure == NULL && i < sizeof(controls) / sizeof(controls[0]); i++) {
        if (!inspect_replacement(&m, pass, controls[i].shape))
            failure = controls[i].label;
    }
    if (failure == NULL && !rejects_before_import(&m, pass, KEY_PARAMETERS_ABSENT))
        failure = "absent RSA key parameters";
    if (failure == NULL && !rejects_before_import(&m, pass, KEY_PARAMETERS_OBJECT))
        failure = "unsupported RSA key parameters";
    if (failure == NULL && !unsupported_key(&m, pass, 3072, 3))
        failure = "multi-prime RSA key";
    if (failure == NULL && !unsupported_key(&m, pass, 4098, 2))
        failure = "RSA key exceeds the import size limit";

done:
    OPENSSL_cleanse(entropy, sizeof(entropy));
    OPENSSL_cleanse(pass, sizeof(pass));
    X509_free(m.other_leaf);
    X509_free(m.leaf);
    X509_free(m.issuer);
    EVP_PKEY_free(m.issuer_key);
    EVP_PKEY_free(m.key);
    if (failure != NULL) {
        fprintf(stderr, "Bundle inspection control failed (%s).\n", failure);
        return 1;
    }
    puts("Protected bundle inspection controls passed.");
    return 0;
}
