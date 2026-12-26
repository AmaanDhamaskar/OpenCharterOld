/* Generate disposable material, test the internal operation and send only public fixtures. */
#define _POSIX_C_SOURCE 200809L

#include "cms-qualification.h"
#include "certificate-test-fixtures.h"

#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/pem.h>
#include <openssl/rand.h>

#define CONTENT_BYTES 128

static int make_password(char password[OC_BUNDLE_PASSWORD_BYTES + 1])
{
    unsigned char bytes[OC_BUNDLE_PASSWORD_BYTES / 2];
    const char hex[] = "0123456789abcdef";
    int ok = RAND_priv_bytes(bytes, sizeof(bytes)) == 1;
    if (ok) {
        for (size_t i = 0; i < sizeof(bytes); i++) {
            password[i * 2] = hex[bytes[i] >> 4];
            password[i * 2 + 1] = hex[bytes[i] & 0x0f];
        }
        password[OC_BUNDLE_PASSWORD_BYTES] = '\0';
    }
    OPENSSL_cleanse(bytes, sizeof(bytes));
    return ok;
}

static int independent_pin(X509 *leaf, unsigned char pin[OC_SEAL_FINGERPRINT_BYTES])
{
    unsigned char *der = NULL;
    unsigned int length;
    int size = i2d_X509(leaf, &der);
    int ok = size > 0 && EVP_Digest(der, (size_t)size, pin, &length, EVP_sha256(), NULL) &&
             length == OC_SEAL_FINGERPRINT_BYTES;
    OPENSSL_free(der);
    return ok;
}

static X509 *large_anchor(EVP_PKEY *key)
{
    const unsigned char unit[] =
        "Disposable synthetic certificate qualification unit";
    X509 *root = certificate(key, "Large synthetic trust anchor", 5, NULL, key, CA,
                             CERT_BEFORE, CERT_AFTER);
    X509_NAME *name = root == NULL ? NULL : X509_NAME_dup(X509_get_subject_name(root));

    if (name == NULL)
        goto fail;
    for (int i = 0; i < 180; i++) {
        if (X509_NAME_add_entry_by_txt(name, "OU", MBSTRING_ASC, unit, -1, -1, 0) != 1)
            goto fail;
    }
    if (X509_set_subject_name(root, name) && X509_set_issuer_name(root, name) &&
        X509_sign(root, key, EVP_sha256()) > 0) {
        X509_NAME_free(name);
        return root;
    }

fail:
    X509_NAME_free(name);
    X509_free(root);
    return NULL;
}

static int rejects(const struct oc_certificate_bundle *bundle, time_t when,
                   enum oc_pdf_seal_profile profile, const unsigned char *pin, size_t pin_length,
                   const unsigned char *digest, size_t digest_length)
{
    struct oc_detached_seal output;
    memset(&output, 0xff, sizeof(output));
    ERR_raise(ERR_LIB_USER, 1);
    if (oc_qualify_detached_seal(bundle, when, profile, pin, pin_length, digest, digest_length,
                                 &output) != 0 ||
        output.length != 0 || ERR_peek_error() != 0)
        return 0;
    for (size_t i = 0; i < sizeof(output.der); i++) {
        if (output.der[i] != 0)
            return 0;
    }
    return 1;
}

/* Only anonymous test IPC consumes these frames. No key, password or raw digest leaves. */
static int frame(const void *data, size_t size)
{
    unsigned char header[] = {size >> 24, size >> 16, size >> 8, size};
    return fwrite(header, 1, sizeof(header), stdout) == sizeof(header) &&
           fwrite(data, 1, size, stdout) == size;
}

static int certificate_frame(X509 *leaf, X509 *const *issuers, int count)
{
    BIO *pem = BIO_new(BIO_s_mem());
    int ok = pem != NULL && PEM_write_bio_X509(pem, leaf);
    for (int i = 0; ok && i < count; i++)
        ok = PEM_write_bio_X509(pem, issuers[i]);
    char *data = NULL;
    long size = ok ? BIO_get_mem_data(pem, &data) : 0;
    ok = size > 0 && frame(data, (size_t)size);
    BIO_free(pem);
    return ok;
}

int main(void)
{
    const char *failure = "synthetic fixture setup";
    unsigned char content[CONTENT_BYTES], digest[OC_PDF_SEAL_DIGEST_BYTES];
    unsigned char local_pin[OC_SEAL_FINGERPRINT_BYTES], replacement_pin[OC_SEAL_FINGERPRINT_BYTES];
    unsigned char large_pin[OC_SEAL_FINGERPRINT_BYTES], fingerprint[OC_SEAL_FINGERPRINT_BYTES];
    char password[OC_BUNDLE_PASSWORD_BYTES + 1];
    unsigned int digest_length;
    struct stat endpoint;
    struct oc_certificate_bundle local = {0}, replacement = {0}, oversized = {0};
    struct oc_detached_seal local_seal, replacement_seal;
    EVP_PKEY *local_key = NULL, *replacement_key = NULL, *issuer_key = NULL, *root_key = NULL;
    X509 *local_leaf = NULL, *replacement_leaf = NULL, *issuer = NULL, *root = NULL;
    X509 *large_root = NULL, *large_leaf = NULL;
    if (fstat(STDOUT_FILENO, &endpoint) != 0 || !S_ISFIFO(endpoint.st_mode) ||
        !OPENSSL_init_crypto(OPENSSL_INIT_NO_LOAD_CONFIG, NULL) || !make_password(password) ||
        RAND_bytes(content, sizeof(content)) != 1)
        goto done;

    /* Include NUL, high-bit bytes and mixed line endings to exercise binary mode. */
    const unsigned char binary_prefix[] = {0, 0xff, '\r', '\n', '\n', 0x80};
    memcpy(content, binary_prefix, sizeof(binary_prefix));
    if (!EVP_Digest(content, sizeof(content), digest, &digest_length, EVP_sha256(), NULL) ||
        digest_length != sizeof(digest))
        goto done;

    local_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)3072);
    replacement_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)4096);
    root_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)2048);
    issuer_key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)2048);
    if (local_key == NULL || replacement_key == NULL || root_key == NULL || issuer_key == NULL)
        goto done;

    local_leaf = certificate(local_key, "Synthetic local seal", 1, NULL, local_key, LEAF,
                             CERT_BEFORE, CERT_AFTER);
    root = certificate(root_key, "Synthetic trust anchor", 2, NULL, root_key, CA,
                       CERT_BEFORE, CERT_AFTER);
    if (local_leaf == NULL || root == NULL)
        goto done;
    issuer = certificate(issuer_key, "Synthetic intermediate", 3, root, root_key, CA,
                         CERT_BEFORE, CERT_AFTER);
    if (issuer == NULL)
        goto done;
    replacement_leaf = certificate(replacement_key, "Synthetic replacement seal", 4, issuer,
                                   issuer_key, LEAF, CERT_BEFORE, CERT_AFTER);
    if (replacement_leaf == NULL)
        goto done;

    failure = "self-signed and replacement seals";
    X509 *chain[] = {root, issuer};
    if (!independent_pin(local_leaf, local_pin) || !independent_pin(replacement_leaf, replacement_pin) ||
        !bundle_from_fixture(password, local_key, local_leaf, NULL, 0, &local) ||
        !bundle_from_fixture(password, replacement_key, replacement_leaf, chain, 2, &replacement) ||
        !oc_qualify_detached_seal(&local, CHECK_TIME, OC_PDF_SEAL_V1, local_pin, sizeof(local_pin),
                                  digest, sizeof(digest), &local_seal) ||
        !oc_qualify_detached_seal(&replacement, CHECK_TIME, OC_PDF_SEAL_V1, replacement_pin,
                                  sizeof(replacement_pin), digest, sizeof(digest), &replacement_seal) ||
        ERR_peek_error() != 0)
        goto done;

    failure = "invalid input and substituted pin";
    if (!rejects(&local, CHECK_TIME, OC_PDF_SEAL_V1, replacement_pin, sizeof(replacement_pin),
                 digest, sizeof(digest)) ||
        !rejects(&local, CHECK_TIME, OC_PDF_SEAL_V1, NULL, 0, digest, sizeof(digest)) ||
        !rejects(&local, CHECK_TIME, OC_PDF_SEAL_V1, local_pin, sizeof(local_pin) - 1,
                 digest, sizeof(digest)) ||
        !rejects(&local, CHECK_TIME, OC_PDF_SEAL_V1, local_pin, sizeof(local_pin), NULL, sizeof(digest)) ||
        !rejects(&local, CHECK_TIME, OC_PDF_SEAL_V1, local_pin, sizeof(local_pin), digest, sizeof(digest) - 1) ||
        !rejects(&local, CHECK_TIME, OC_PDF_SEAL_V1, local_pin, sizeof(local_pin), content, sizeof(digest) + 1) ||
        !rejects(&local, CHECK_TIME, 0, local_pin, sizeof(local_pin), digest, sizeof(digest)) ||
        !rejects(&local, CERT_AFTER, OC_PDF_SEAL_V1, local_pin, sizeof(local_pin), digest, sizeof(digest)) ||
        !rejects(NULL, CHECK_TIME, OC_PDF_SEAL_V1, local_pin, sizeof(local_pin), digest, sizeof(digest)) ||
        oc_qualify_detached_seal(&local, CHECK_TIME, OC_PDF_SEAL_V1, local_pin, sizeof(local_pin),
                                 digest, sizeof(digest), NULL) ||
        ERR_peek_error() != 0)
        goto done;

    failure = "oversized eligible path";
    large_root = large_anchor(root_key);
    if (large_root == NULL)
        goto done;
    large_leaf = certificate(replacement_key, "Synthetic large-path seal", 6, large_root,
                             root_key, LEAF, CERT_BEFORE, CERT_AFTER);
    if (large_leaf == NULL || !independent_pin(large_leaf, large_pin))
        goto done;

    X509 *large_chain[] = {large_root};
    int anchor_size = i2d_X509(large_root, NULL);
    int leaf_size = i2d_X509(large_leaf, NULL);
    if (anchor_size <= 0 || leaf_size <= 0 || anchor_size + leaf_size <= OC_PDF_SEAL_DER_CAPACITY ||
        !bundle_from_fixture(password, replacement_key, large_leaf, large_chain, 1, &oversized) ||
        !oc_check_seal_certificate(&oversized, CHECK_TIME, large_pin, sizeof(large_pin), fingerprint) ||
        !rejects(&oversized, CHECK_TIME, OC_PDF_SEAL_V1, large_pin, sizeof(large_pin),
                 digest, sizeof(digest)))
        goto done;

    failure = "private verification handoff";
    if (!frame(content, sizeof(content)) || !frame(local_seal.der, local_seal.length) ||
        !certificate_frame(local_leaf, NULL, 0) || !certificate_frame(local_leaf, NULL, 0) ||
        !frame(replacement_seal.der, replacement_seal.length) ||
        !certificate_frame(replacement_leaf, chain, 2) || !certificate_frame(root, NULL, 0) ||
        fflush(stdout) != 0)
        goto done;
    failure = NULL;

done:
    oc_certificate_bundle_clear(&oversized);
    oc_certificate_bundle_clear(&replacement);
    oc_certificate_bundle_clear(&local);
    X509_free(large_leaf);
    X509_free(large_root);
    X509_free(replacement_leaf);
    X509_free(issuer);
    X509_free(root);
    X509_free(local_leaf);
    EVP_PKEY_free(issuer_key);
    EVP_PKEY_free(root_key);
    EVP_PKEY_free(replacement_key);
    EVP_PKEY_free(local_key);
    OPENSSL_cleanse(&replacement_seal, sizeof(replacement_seal));
    OPENSSL_cleanse(&local_seal, sizeof(local_seal));
    OPENSSL_cleanse(password, sizeof(password));
    OPENSSL_cleanse(content, sizeof(content));
    OPENSSL_cleanse(digest, sizeof(digest));
    ERR_clear_error();
    if (failure != NULL) {
        fprintf(stderr, "Native CMS qualification failed during %s.\n", failure);
        return 1;
    }
    return 0;
}
