#include "bundle-inspection.h"

#include <stdint.h>
#include <string.h>

#include <openssl/asn1.h>
#include <openssl/crypto.h>
#include <openssl/err.h>

#define MIN_ITERATIONS 100000
#define MAX_ITERATIONS 300000
#define AES_BLOCK_BYTES 16
#define RSA_MODULUS_MAX_BYTES 512
#define RSA_PUBLIC_EXPONENT_MAX_BYTES 4
#define RSA_PRIME_MAX_BYTES 256

struct bytes {
    const unsigned char *start;
    const unsigned char *end;
};

/* Bound opaque ASN.1 payloads that OpenSSL's unpack helpers can decode as a prefix. */
static int take(struct bytes *input, int tag, int tag_class, int flags, struct bytes *body)
{
    const unsigned char *cursor = input->start;
    long length;
    int actual_tag, actual_class;
    if (cursor == input->end ||
        ASN1_get_object(&cursor, &length, &actual_tag, &actual_class, input->end - cursor) != flags ||
        actual_tag != tag || actual_class != tag_class || length < 0 || length > input->end - cursor)
        return 0;

    *body = (struct bytes){cursor, cursor + length};
    input->start = body->end;
    return 1;
}

static int take_sequence(struct bytes *input, struct bytes *body)
{
    return take(input, V_ASN1_SEQUENCE, V_ASN1_UNIVERSAL, V_ASN1_CONSTRUCTED, body);
}

static int take_explicit(struct bytes *input, struct bytes *body)
{
    return take(input, 0, V_ASN1_CONTEXT_SPECIFIC, V_ASN1_CONSTRUCTED, body);
}

static int read_nid(struct bytes *input)
{
    ASN1_OBJECT *oid = d2i_ASN1_OBJECT(NULL, &input->start, input->end - input->start);
    int nid = oid == NULL ? NID_undef : OBJ_obj2nid(oid);
    ASN1_OBJECT_free(oid);
    return nid;
}

static int integer_is(const ASN1_INTEGER *integer, int64_t expected)
{
    int64_t value;
    return integer != NULL && ASN1_INTEGER_get_int64(&value, integer) && value == expected;
}

static int read_version(struct bytes *input, int expected)
{
    ASN1_INTEGER *version = d2i_ASN1_INTEGER(NULL, &input->start, input->end - input->start);
    int ok = integer_is(version, expected);
    ASN1_INTEGER_free(version);
    return ok;
}

static int content_info(struct bytes *input, int *nid, struct bytes *body)
{
    struct bytes fields;
    if (!take_sequence(input, &fields))
        return 0;

    *nid = read_nid(&fields);
    return *nid != NID_undef && take_explicit(&fields, body) && fields.start == fields.end;
}

static int octets(struct bytes input, struct bytes *body)
{
    return take(&input, V_ASN1_OCTET_STRING, V_ASN1_UNIVERSAL, 0, body) &&
           input.start == input.end;
}

static int string_size(const ASN1_STRING *string, int min, int max)
{
    int length = string == NULL ? 0 : ASN1_STRING_length(string);
    return length >= min && length <= max;
}

static int bounded_iterations(const ASN1_INTEGER *integer)
{
    int64_t value;
    return integer != NULL && ASN1_INTEGER_get_int64(&value, integer) &&
           value >= MIN_ITERATIONS && value <= MAX_ITERATIONS;
}

static int digest_algorithm(const X509_ALGOR *algorithm, int nid)
{
    const ASN1_OBJECT *oid;
    int parameter;
    if (algorithm == NULL)
        return 0;
    X509_ALGOR_get0(&oid, &parameter, NULL, algorithm);
    return OBJ_obj2nid(oid) == nid && (parameter == V_ASN1_UNDEF || parameter == V_ASN1_NULL);
}

static int valid_mac(const PKCS12 *bundle)
{
    const X509_ALGOR *algorithm = NULL;
    const ASN1_OCTET_STRING *digest = NULL, *salt = NULL;
    const ASN1_INTEGER *iterations = NULL;
    if (!PKCS12_mac_present(bundle))
        return 0;
    PKCS12_get0_mac(&digest, &algorithm, &salt, &iterations, bundle);
    return digest_algorithm(algorithm, NID_sha256) && string_size(digest, 32, 32) &&
           string_size(salt, 8, 64) && bounded_iterations(iterations);
}

static const ASN1_STRING *algorithm_parameter(const X509_ALGOR *algorithm, int nid, int type)
{
    const ASN1_OBJECT *oid;
    const void *value = NULL;
    int parameter;
    if (algorithm == NULL)
        return NULL;
    X509_ALGOR_get0(&oid, &parameter, &value, algorithm);
    return OBJ_obj2nid(oid) == nid && parameter == type ? value : NULL;
}

static int valid_pbe(const X509_ALGOR *algorithm)
{
    const ASN1_STRING *parameters = algorithm_parameter(algorithm, NID_pbes2, V_ASN1_SEQUENCE);
    if (!string_size(parameters, 1, 256))
        return 0;

    const unsigned char *start = ASN1_STRING_get0_data(parameters), *cursor = start;
    int length = ASN1_STRING_length(parameters);
    PBE2PARAM *pbe = d2i_PBE2PARAM(NULL, &cursor, length);
    PBKDF2PARAM *kdf = NULL;
    int ok = 0;
    if (pbe == NULL || cursor != start + length ||
        !string_size(algorithm_parameter(pbe->encryption, NID_aes_256_cbc, V_ASN1_OCTET_STRING),
                     AES_BLOCK_BYTES, AES_BLOCK_BYTES))
        goto done;

    parameters = algorithm_parameter(pbe->keyfunc, NID_id_pbkdf2, V_ASN1_SEQUENCE);
    if (!string_size(parameters, 1, 256))
        goto done;

    cursor = start = ASN1_STRING_get0_data(parameters);
    length = ASN1_STRING_length(parameters);
    kdf = d2i_PBKDF2PARAM(NULL, &cursor, length);
    ok = kdf != NULL && cursor == start + length && bounded_iterations(kdf->iter) &&
         ASN1_TYPE_get(kdf->salt) == V_ASN1_OCTET_STRING &&
         string_size(kdf->salt->value.octet_string, 8, 64) &&
         (kdf->keylength == NULL || integer_is(kdf->keylength, 32)) &&
         digest_algorithm(kdf->prf, NID_hmacWithSHA256);

done:
    PBKDF2PARAM_free(kdf);
    PBE2PARAM_free(pbe);
    return ok;
}

static unsigned char *decrypt(const X509_ALGOR *algorithm, const ASN1_OCTET_STRING *ciphertext,
                              const char *password, int *length)
{
    if (!string_size(ciphertext, AES_BLOCK_BYTES, OC_BUNDLE_MAX_BYTES) ||
        ASN1_STRING_length(ciphertext) % AES_BLOCK_BYTES != 0 || !valid_pbe(algorithm))
        return NULL;

    return PKCS12_pbe_crypt(algorithm, password, OC_BUNDLE_PASSWORD_BYTES,
                            ASN1_STRING_get0_data(ciphertext), ASN1_STRING_length(ciphertext),
                            NULL, length, 0);
}

/* Metadata never selects the key or the leaf. Reject ambiguous or unknown attributes. */
static int valid_attributes(struct bytes fields)
{
    struct bytes attributes;
    int friendly_name = 0, local_key_id = 0;
    if (fields.start == fields.end)
        return 1;
    if (!take(&fields, V_ASN1_SET, V_ASN1_UNIVERSAL, V_ASN1_CONSTRUCTED, &attributes) ||
        fields.start != fields.end || attributes.start == attributes.end)
        return 0;

    while (attributes.start != attributes.end) {
        X509_ATTRIBUTE *attribute = d2i_X509_ATTRIBUTE(NULL, &attributes.start,
                                                     attributes.end - attributes.start);
        int ok = 0;
        if (attribute != NULL && X509_ATTRIBUTE_count(attribute) == 1) {
            int nid = OBJ_obj2nid(X509_ATTRIBUTE_get0_object(attribute));
            if (nid == NID_friendlyName && !friendly_name) {
                ASN1_STRING *name = X509_ATTRIBUTE_get0_data(attribute, 0, V_ASN1_BMPSTRING, NULL);
                ok = string_size(name, 2, 128) && ASN1_STRING_length(name) % 2 == 0;
                friendly_name = 1;
            } else if (nid == NID_localKeyID && !local_key_id) {
                ok = string_size(X509_ATTRIBUTE_get0_data(attribute, 0, V_ASN1_OCTET_STRING, NULL),
                                 1, 64);
                local_key_id = 1;
            }
        }
        X509_ATTRIBUTE_free(attribute);
        if (!ok)
            return 0;
    }
    return 1;
}

static int take_bag(struct bytes *safe, int nid, struct bytes *payload)
{
    struct bytes fields;
    return take_sequence(safe, &fields) && read_nid(&fields) == nid &&
           take_explicit(&fields, payload) && valid_attributes(fields);
}

/* Bound the positive INTEGER magnitude without decoding private components. */
static int bounded_component(struct bytes *input, size_t maximum)
{
    struct bytes value;
    if (!take(input, V_ASN1_INTEGER, V_ASN1_UNIVERSAL, 0, &value) ||
        value.start == value.end || (*value.start & 0x80) != 0)
        return 0;

    if (*value.start == 0) {
        value.start++;
        if (value.start == value.end || (*value.start & 0x80) == 0)
            return 0;
    }
    return (size_t)(value.end - value.start) <= maximum;
}

static int two_prime_key(struct bytes input)
{
    struct bytes fields;
    if (!take_sequence(&input, &fields) || input.start != input.end || !read_version(&fields, 0))
        return 0;

    /* PKCS#1 order: n, e, d, p, q, dP, dQ, qInv. Version zero has no otherPrimeInfos. */
    static const size_t limits[] = {
        RSA_MODULUS_MAX_BYTES, RSA_PUBLIC_EXPONENT_MAX_BYTES, RSA_MODULUS_MAX_BYTES,
        RSA_PRIME_MAX_BYTES, RSA_PRIME_MAX_BYTES, RSA_PRIME_MAX_BYTES,
        RSA_PRIME_MAX_BYTES, RSA_PRIME_MAX_BYTES,
    };
    for (size_t i = 0; i < sizeof(limits) / sizeof(limits[0]); i++) {
        if (!bounded_component(&fields, limits[i]))
            return 0;
    }
    return fields.start == fields.end;
}

static int complete_private_key(const unsigned char *data, int length)
{
    struct bytes input = {data, data + length}, fields, algorithm, parameters, key;
    return take_sequence(&input, &fields) && input.start == input.end &&
           read_version(&fields, 0) && take_sequence(&fields, &algorithm) &&
           read_nid(&algorithm) == NID_rsaEncryption &&
           take(&algorithm, V_ASN1_NULL, V_ASN1_UNIVERSAL, 0, &parameters) &&
           parameters.start == parameters.end && algorithm.start == algorithm.end &&
           octets(fields, &key) && two_prime_key(key);
}

static int inspect_key(struct bytes input, const char *password)
{
    struct bytes bags, payload;
    if (!take_sequence(&input, &bags) || input.start != input.end ||
        !take_bag(&bags, NID_pkcs8ShroudedKeyBag, &payload) || bags.start != bags.end)
        return 0;

    const unsigned char *cursor = payload.start;
    X509_SIG *key = d2i_X509_SIG(NULL, &cursor, payload.end - cursor);
    unsigned char *plaintext = NULL;
    int length = 0;
    if (key != NULL && cursor == payload.end) {
        const X509_ALGOR *algorithm;
        const ASN1_OCTET_STRING *ciphertext;
        X509_SIG_get0(key, &algorithm, &ciphertext);
        plaintext = decrypt(algorithm, ciphertext, password, &length);
    }

    int ok = plaintext != NULL && complete_private_key(plaintext, length);
    OPENSSL_clear_free(plaintext, length);
    X509_SIG_free(key);
    return ok;
}

static int der_primitive(int tag, struct bytes value)
{
    size_t length = (size_t)(value.end - value.start);
    switch (tag) {
    case V_ASN1_EOC:
        return 0;
    case V_ASN1_BOOLEAN:
        return length == 1 && (*value.start == 0 || *value.start == 0xff);
    case V_ASN1_INTEGER:
    case V_ASN1_ENUMERATED:
        return length > 0 && (length == 1 ||
               !((value.start[0] == 0 && (value.start[1] & 0x80) == 0) ||
                 (value.start[0] == 0xff && (value.start[1] & 0x80) != 0)));
    case V_ASN1_BIT_STRING:
        return length > 0 && *value.start < 8 &&
               (length > 1 || *value.start == 0) &&
               (value.end[-1] & ((1U << *value.start) - 1U)) == 0;
    case V_ASN1_NULL:
        return length == 0;
    default:
        return 1;
    }
}

/* Check the authenticated bytes before decoding. In particular, OpenSSL
 * preserves the original encoding in a separate cache for each X509_NAME. The X.509
 * certificate uses SET OF for the entries in a relative distinguished name. */
static int der_fields(struct bytes fields, unsigned int depth, int sorted)
{
    struct bytes previous = {0};
    if (depth > 12)
        return 0;

    while (fields.start != fields.end) {
        const unsigned char *body = fields.start;
        long length;
        int tag, tag_class;
        int flags = ASN1_get_object(&body, &length, &tag, &tag_class, fields.end - body);
        if ((flags != 0 && flags != V_ASN1_CONSTRUCTED) || length < 0 ||
            length > fields.end - body || tag < 0)
            return 0;

        int constructed = flags == V_ASN1_CONSTRUCTED;
        unsigned char header[3 + 2 * sizeof(int)], *after_header = header;
        ASN1_put_object(&after_header, constructed, (int)length, tag, tag_class);
        if (body - fields.start != after_header - header ||
            memcmp(fields.start, header, (size_t)(after_header - header)) != 0)
            return 0;

        struct bytes value = {body, body + length};
        int universal = tag_class == V_ASN1_UNIVERSAL;
        if (universal && (constructed != (tag == V_ASN1_SEQUENCE || tag == V_ASN1_SET) ||
                          (tag == V_ASN1_SET && length == 0)))
            return 0;

        if (constructed) {
            if (!der_fields(value, depth + 1, universal && tag == V_ASN1_SET))
                return 0;
        } else if (universal && !der_primitive(tag, value)) {
            return 0;
        }

        if (sorted && previous.start != NULL) {
            size_t prior = (size_t)(previous.end - previous.start);
            size_t current = (size_t)(value.end - fields.start);
            int order = memcmp(previous.start, fields.start, prior < current ? prior : current);
            if (order > 0 || (order == 0 && prior > current))
                return 0;
        }
        previous = (struct bytes){fields.start, value.end};
        fields.start = value.end;
    }
    return 1;
}

/* The T25 extension values are themselves DER inside OCTET STRINGs. In DER,
 * the named bits in keyUsage omit all trailing zero bits. */
static int exact_extension_values(X509 *cert)
{
    int count = X509_get_ext_count(cert);
    for (int i = 0; i < count; i++) {
        X509_EXTENSION *extension = X509_get_ext(cert, i);
        const ASN1_OCTET_STRING *value = X509_EXTENSION_get_data(extension);
        const unsigned char *start = ASN1_STRING_get0_data(value);
        int length = ASN1_STRING_length(value);
        if (start == NULL || length <= 0)
            return 0;
        struct bytes fields = {start, start + length};
        if (!der_fields(fields, 0, 0))
            return 0;
        if (OBJ_obj2nid(X509_EXTENSION_get_object(extension)) == NID_key_usage) {
            struct bytes bits;
            if (!take(&fields, V_ASN1_BIT_STRING, V_ASN1_UNIVERSAL, 0, &bits) ||
                bits.end - bits.start <= 1 || (bits.end[-1] & (1U << *bits.start)) == 0)
                return 0;
        }
    }
    return 1;
}

/* A fresh provider encoding checks the DER RSAPublicKey inside the SPKI
 * BIT STRING as well as the algorithm and unused bits in its wrapper. */
static int exact_public_key(X509 *cert)
{
    unsigned char *actual = NULL, *canonical = NULL;
    int length = i2d_X509_PUBKEY(X509_get_X509_PUBKEY(cert), &actual);
    int ok = length > 0 && i2d_PUBKEY(X509_get0_pubkey(cert), &canonical) == length &&
             memcmp(actual, canonical, (size_t)length) == 0;
    OPENSSL_free(canonical);
    OPENSSL_free(actual);
    return ok;
}

/* Compare a fresh certificate encoding as well as checking the preserved
 * bytes. The round trip enforces schema defaults such as critical FALSE. */
static int exact_certificate_encoding(X509 *cert, struct bytes input)
{
    const ASN1_BIT_STRING *signature;
    X509_get0_signature(&signature, NULL, cert);
    if (signature == NULL || (signature->flags & 7) != 0 ||
        !exact_public_key(cert) || !exact_extension_values(cert))
        return 0;

    unsigned char *encoded = NULL;
    int length = i2d_re_X509_tbs(cert, NULL) > 0 ? i2d_X509(cert, &encoded) : 0;
    int ok = length > 0 && length == input.end - input.start &&
             memcmp(input.start, encoded, (size_t)length) == 0;
    OPENSSL_free(encoded);
    return ok;
}

static X509 *read_certificate(struct bytes *bags, int exact)
{
    struct bytes payload, certificate, wrapper;
    if (!take_bag(bags, NID_certBag, &payload) ||
        !take_sequence(&payload, &certificate) || payload.start != payload.end ||
        read_nid(&certificate) != NID_x509Certificate ||
        !take_explicit(&certificate, &wrapper) || certificate.start != certificate.end ||
        !octets(wrapper, &certificate) || (exact && !der_fields(certificate, 0, 0)))
        return NULL;

    const unsigned char *cursor = certificate.start;
    X509 *cert = d2i_X509(NULL, &cursor, certificate.end - cursor);
    if (cert != NULL && cursor == certificate.end &&
        (!exact || exact_certificate_encoding(cert, certificate)))
        return cert;
    X509_free(cert);
    return NULL;
}

static int collect_certificates(struct bytes input, X509 *certificates[OC_BUNDLE_MAX_CERTIFICATES],
                                int *count, int exact)
{
    struct bytes bags;
    if (!take_sequence(&input, &bags) || input.start != input.end)
        return 0;

    while (bags.start != bags.end) {
        if (*count == OC_BUNDLE_MAX_CERTIFICATES)
            return 0;
        X509 *cert = read_certificate(&bags, exact);
        if (cert == NULL)
            return 0;
        for (int i = 0; i < *count; i++) {
            if (X509_cmp(cert, certificates[i]) == 0) {
                X509_free(cert);
                return 0;
            }
        }
        certificates[(*count)++] = cert;
    }
    return *count > 0;
}

static int inspect_certificates(struct bytes encoded, const char *password,
                                X509 *certificates[OC_BUNDLE_MAX_CERTIFICATES], int *count, int exact)
{
    const unsigned char *cursor = encoded.start;
    PKCS7 *safe = d2i_PKCS7(NULL, &cursor, encoded.end - cursor);
    unsigned char *plaintext = NULL;
    int length = 0;
    if (safe != NULL && cursor == encoded.end && PKCS7_type_is_encrypted(safe) &&
        safe->d.encrypted != NULL && integer_is(safe->d.encrypted->version, 0)) {
        const PKCS7_ENC_CONTENT *content = safe->d.encrypted->enc_data;
        if (content != NULL && OBJ_obj2nid(content->content_type) == NID_pkcs7_data)
            plaintext = decrypt(content->algorithm, content->enc_data, password, &length);
    }

    int ok = plaintext != NULL &&
             collect_certificates((struct bytes){plaintext, plaintext + length}, certificates, count, exact);
    OPENSSL_clear_free(plaintext, length);
    PKCS7_free(safe);
    return ok;
}

static int inspect_safes(struct bytes input, const char *password,
                         X509 *certificates[OC_BUNDLE_MAX_CERTIFICATES], int *count, int exact)
{
    struct bytes safes, key = {0}, certs = {0};
    if (!take_sequence(&input, &safes) || input.start != input.end)
        return 0;

    for (int i = 0; i < 2; i++) {
        const unsigned char *start = safes.start;
        struct bytes body;
        int nid;
        if (!content_info(&safes, &nid, &body))
            return 0;
        if (nid == NID_pkcs7_data && key.start == NULL) {
            if (!octets(body, &key))
                return 0;
        } else if (nid == NID_pkcs7_encrypted && certs.start == NULL) {
            certs = (struct bytes){start, safes.start};
        } else {
            return 0;
        }
    }

    return safes.start == safes.end && key.start != NULL && certs.start != NULL &&
           inspect_certificates(certs, password, certificates, count, exact) &&
           inspect_key(key, password);
}

static int unique_leaf(const struct oc_certificate_bundle *parsed, X509 *const *certs, int count)
{
    X509 *match = NULL;
    int chain_count = parsed->chain == NULL ? 0 : sk_X509_num(parsed->chain);
    if (parsed->key == NULL || parsed->leaf == NULL || chain_count != count - 1)
        return 0;
    for (int i = 0; i < count; i++) {
        if (X509_check_private_key(certs[i], parsed->key) == 1) {
            if (match != NULL)
                return 0;
            match = certs[i];
        }
    }
    return match != NULL && X509_cmp(match, parsed->leaf) == 0;
}

void oc_certificate_bundle_clear(struct oc_certificate_bundle *bundle)
{
    EVP_PKEY_free(bundle->key);
    X509_free(bundle->leaf);
    sk_X509_pop_free(bundle->chain, X509_free);
    *bundle = (struct oc_certificate_bundle){0};
}

static int inspect_bundle(const unsigned char *data, size_t length,
                          const char *password, size_t password_length,
                          struct oc_certificate_bundle *result, int exact)
{
    char pass[OC_BUNDLE_PASSWORD_BYTES + 1] = {0};
    PKCS12 *bundle = NULL;
    X509 *certificates[OC_BUNDLE_MAX_CERTIFICATES];
    struct oc_certificate_bundle parsed = {0};
    int count = 0, ok = 0;

    if (data == NULL || length == 0 || length > OC_BUNDLE_MAX_BYTES ||
        password == NULL || password_length != OC_BUNDLE_PASSWORD_BYTES ||
        result == NULL || result->key != NULL || result->leaf != NULL || result->chain != NULL)
        goto done;
    for (size_t i = 0; i < password_length; i++) {
        if (memchr("0123456789abcdef", (unsigned char)password[i], 16) == NULL)
            goto done;
    }
    memcpy(pass, password, password_length);

    struct bytes input = {data, data + length}, fields, wrapper, authsafes;
    const unsigned char *cursor = data;
    int nid;
    if (!take_sequence(&input, &fields) || input.start != input.end ||
        !read_version(&fields, 3) || !content_info(&fields, &nid, &wrapper) ||
        nid != NID_pkcs7_data || !octets(wrapper, &authsafes))
        goto done;

    bundle = d2i_PKCS12(NULL, &cursor, (long)length);
    if (bundle == NULL || cursor != input.end || !valid_mac(bundle) ||
        !PKCS12_verify_mac(bundle, pass, OC_BUNDLE_PASSWORD_BYTES) ||
        !inspect_safes(authsafes, pass, certificates, &count, exact) ||
        !PKCS12_parse(bundle, pass, &parsed.key, &parsed.leaf, &parsed.chain) ||
        !unique_leaf(&parsed, certificates, count))
        goto done;

    *result = parsed;
    parsed = (struct oc_certificate_bundle){0};
    ok = 1;

done:
    OPENSSL_cleanse(pass, sizeof(pass));
    oc_certificate_bundle_clear(&parsed);
    for (int i = 0; i < count; i++)
        X509_free(certificates[i]);
    PKCS12_free(bundle);
    ERR_clear_error();
    return ok;
}

int oc_inspect_bundle(const unsigned char *data, size_t length,
                      const char *password, size_t password_length,
                      struct oc_certificate_bundle *result)
{
    return inspect_bundle(data, length, password, password_length, result, 0);
}

int oc_inspect_exact_bundle(const unsigned char *data, size_t length,
                            const char *password, size_t password_length,
                            struct oc_certificate_bundle *result)
{
    return inspect_bundle(data, length, password, password_length, result, 1);
}
