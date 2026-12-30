// SPDX-License-Identifier: AGPL-3.0-or-later

/* Private integration fixture. The disposable key exists only in this process. */
#define _POSIX_C_SOURCE 200809L

#include "certificate-test-fixtures.h"
#include "cms-qualification.h"

#include <stdio.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/pem.h>

static time_t fixture_time;

time_t __real_time(time_t *result);

/* Linked only into this test fixture. OpenSSL reads its clock via ASN1_TIME_adj. */
time_t __wrap_time(time_t *result)
{
    if (fixture_time == 0)
        return __real_time(result);
    if (result != NULL)
        *result = fixture_time;
    return fixture_time;
}

static int fifo(int fd)
{
    struct stat endpoint;
    return fstat(fd, &endpoint) == 0 && S_ISFIFO(endpoint.st_mode);
}

static int frame(const void *data, size_t size)
{
    unsigned char header[] = {size >> 24, size >> 16, size >> 8, size};
    return fwrite(header, 1, sizeof(header), stdout) == sizeof(header) &&
           fwrite(data, 1, size, stdout) == size;
}

static int is_hex_password(const char password[OC_BUNDLE_PASSWORD_BYTES + 1])
{
    for (size_t index = 0; index < OC_BUNDLE_PASSWORD_BYTES; index++) {
        const char digit = password[index];
        if (!(digit >= '0' && digit <= '9') && !(digit >= 'a' && digit <= 'f'))
            return 0;
    }
    return password[OC_BUNDLE_PASSWORD_BYTES] == '\0';
}

int main(int argc, char **argv)
{
    const int standard = argc == 2 && strcmp(argv[1], "standard") == 0;
    unsigned char digests[2][OC_PDF_SEAL_DIGEST_BYTES];
    unsigned char pin[OC_SEAL_FINGERPRINT_BYTES];
    char password[OC_BUNDLE_PASSWORD_BYTES + 1] = {0};
    struct oc_certificate_bundle bundle = {0};
    struct oc_detached_seal seals[2];
    EVP_PKEY *key = NULL;
    X509 *leaf = NULL;
    BIO *pem = NULL;
    unsigned char *leaf_der = NULL;
    char *public_certificate = NULL;
    unsigned int pin_length;
    int ok = 0;

    if ((argc != 1 && !standard) || prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) != 0 ||
        !fifo(STDIN_FILENO) || !fifo(STDOUT_FILENO) ||
        !OPENSSL_init_crypto(OPENSSL_INIT_NO_LOAD_CONFIG, NULL) ||
        fread(digests[0], 1, sizeof(digests[0]), stdin) != sizeof(digests[0]) ||
        (standard &&
         (fread(digests[1], 1, sizeof(digests[1]), stdin) != sizeof(digests[1]) ||
          CRYPTO_memcmp(digests[0], digests[1], sizeof(digests[0])) == 0)) ||
        fread(password, 1, sizeof(password) - 1, stdin) != sizeof(password) - 1 ||
        fgetc(stdin) != EOF || ferror(stdin) ||
        !is_hex_password(password))
        goto done;

    key = EVP_PKEY_Q_keygen(NULL, NULL, "RSA", (size_t)3072);
    if (key == NULL)
        goto done;
    leaf = certificate(key, "Synthetic CMS receipt leaf", 1, NULL, key, LEAF,
                       CERT_BEFORE, CERT_AFTER);
    if (leaf == NULL)
        goto done;
    int leaf_length = i2d_X509(leaf, &leaf_der);
    if (leaf_length <= 0 ||
        !EVP_Digest(leaf_der, (size_t)leaf_length, pin, &pin_length, EVP_sha256(), NULL) ||
        pin_length != sizeof(pin) ||
        !bundle_from_fixture(password, key, leaf, NULL, 0, &bundle))
        goto done;

    for (size_t index = 0; index < 2; index++) {
        fixture_time = CHECK_TIME + (time_t)index;
        const unsigned char *digest = digests[standard ? index : 0];
        if (!oc_qualify_detached_seal(&bundle, fixture_time, OC_PDF_SEAL_V1,
                                     pin, sizeof(pin), digest, sizeof(digests[0]),
                                     &seals[index]))
            goto done;
    }
    fixture_time = 0;

    pem = BIO_new(BIO_s_mem());
    if (pem == NULL || !PEM_write_bio_X509(pem, leaf))
        goto done;
    long pem_length = BIO_get_mem_data(pem, &public_certificate);

    /* X509 holds a reference to the original key until it is freed. */
    X509_free(leaf);
    leaf = NULL;
    oc_certificate_bundle_clear(&bundle);
    EVP_PKEY_free(key);
    key = NULL;
    OPENSSL_cleanse(password, sizeof(password));
    OPENSSL_cleanse(digests, sizeof(digests));

    ok = pem_length > 0 && frame(public_certificate, (size_t)pem_length) &&
         frame(seals[0].der, seals[0].length) && frame(seals[1].der, seals[1].length) &&
         fflush(stdout) == 0;

done:
    BIO_free(pem);
    OPENSSL_free(leaf_der);
    X509_free(leaf);
    EVP_PKEY_free(key);
    oc_certificate_bundle_clear(&bundle);
    OPENSSL_cleanse(password, sizeof(password));
    OPENSSL_cleanse(digests, sizeof(digests));
    OPENSSL_cleanse(seals, sizeof(seals));
    ERR_clear_error();
    return ok ? 0 : 1;
}
