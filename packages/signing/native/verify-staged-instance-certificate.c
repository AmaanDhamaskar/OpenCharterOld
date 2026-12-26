/* Validate both files from our own exporter before publishing the staged directory. */
#include <stdio.h>
#include <string.h>

#include <openssl/crypto.h>
#include <openssl/pem.h>
#include <openssl/pkcs12.h>

#define OUTPUT_LIMIT 16384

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
    char password[66] = {0};
    const unsigned char *end = data;
    PKCS12 *bundle = NULL;
    EVP_PKEY *key = NULL;
    EVP_PKEY_CTX *key_check = NULL;
    X509 *leaf = NULL;
    STACK_OF(X509) *chain = NULL;
    BIO *pem = NULL;
    char *encoded = NULL;
    int ok = 0;

    if (argc != 3 || fgets(password, sizeof(password), stdin) == NULL ||
        strlen(password) != 65 || password[64] != '\n')
        goto done;
    password[64] = '\0';

    size_t length = read_complete(argv[1], data);
    if (length == 0)
        goto done;

    /* The decoder can accept a valid prefix. Require the entire staged file. */
    bundle = d2i_PKCS12(NULL, &end, (long)length);
    if (bundle == NULL || end != data + length || !PKCS12_mac_present(bundle) ||
        !PKCS12_verify_mac(bundle, password, 64) ||
        !PKCS12_parse(bundle, password, &key, &leaf, &chain) ||
        key == NULL || leaf == NULL || sk_X509_num(chain) > 0 ||
        X509_check_private_key(leaf, key) != 1 || X509_verify(leaf, key) != 1)
        goto done;

    key_check = EVP_PKEY_CTX_new_from_pkey(NULL, key, NULL);
    if (key_check == NULL || EVP_PKEY_pairwise_check(key_check) != 1)
        goto done;

    /* The public file must be exactly the PEM OpenSSL writes for this leaf. */
    length = read_complete(argv[2], data);
    pem = BIO_new(BIO_s_mem());
    if (length == 0 || pem == NULL || PEM_write_bio_X509(pem, leaf) != 1)
        goto done;

    ok = BIO_get_mem_data(pem, &encoded) == (long)length &&
         memcmp(encoded, data, length) == 0;

done:
    OPENSSL_cleanse(password, sizeof(password));
    BIO_free(pem);
    sk_X509_pop_free(chain, X509_free);
    X509_free(leaf);
    EVP_PKEY_CTX_free(key_check);
    EVP_PKEY_free(key);
    PKCS12_free(bundle);
    return ok ? 0 : 1;
}
