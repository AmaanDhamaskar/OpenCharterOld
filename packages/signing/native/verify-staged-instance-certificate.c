/* Validate both files from our own exporter before publishing the staged directory. */
#include <stdio.h>
#include <string.h>

#include "bundle-inspection.h"

#include <openssl/crypto.h>
#include <openssl/pem.h>

#define OUTPUT_LIMIT (OC_BUNDLE_MAX_BYTES + 1)

static size_t read_complete(const char *path, unsigned char data[OUTPUT_LIMIT])
{
    FILE *file = fopen(path, "rb");
    if (file == NULL)
        return 0;

    size_t length = fread(data, 1, OUTPUT_LIMIT, file);
    int complete = feof(file) && !ferror(file);
    if (fclose(file) != 0 || !complete)
        return 0;
    return length;
}

int main(int argc, char **argv)
{
    unsigned char data[OUTPUT_LIMIT];
    char password[OC_BUNDLE_PASSWORD_BYTES + 2] = {0};
    struct oc_certificate_bundle bundle = {0};
    EVP_PKEY_CTX *key_check = NULL;
    BIO *pem = NULL;
    char *encoded = NULL;
    int ok = 0;

    if (argc != 3 || !OPENSSL_init_crypto(OPENSSL_INIT_NO_LOAD_CONFIG, NULL) ||
        fgets(password, sizeof(password), stdin) == NULL ||
        strlen(password) != OC_BUNDLE_PASSWORD_BYTES + 1 ||
        password[OC_BUNDLE_PASSWORD_BYTES] != '\n')
        goto done;

    size_t length = read_complete(argv[1], data);
    if (!oc_inspect_bundle(data, length, password, OC_BUNDLE_PASSWORD_BYTES, &bundle) ||
        sk_X509_num(bundle.chain) > 0 || X509_verify(bundle.leaf, bundle.key) != 1)
        goto done;

    key_check = EVP_PKEY_CTX_new_from_pkey(NULL, bundle.key, NULL);
    if (key_check == NULL || EVP_PKEY_pairwise_check(key_check) != 1)
        goto done;

    /* The public file must be exactly the PEM OpenSSL writes for this leaf. */
    length = read_complete(argv[2], data);
    pem = BIO_new(BIO_s_mem());
    if (length == 0 || pem == NULL || PEM_write_bio_X509(pem, bundle.leaf) != 1)
        goto done;

    ok = BIO_get_mem_data(pem, &encoded) == (long)length &&
         memcmp(encoded, data, length) == 0;

done:
    OPENSSL_cleanse(password, sizeof(password));
    OPENSSL_cleanse(data, sizeof(data));
    BIO_free(pem);
    EVP_PKEY_CTX_free(key_check);
    oc_certificate_bundle_clear(&bundle);
    return ok ? 0 : 1;
}
