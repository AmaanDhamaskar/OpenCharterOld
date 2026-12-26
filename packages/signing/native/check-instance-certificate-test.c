/* Checks a disposable instance bundle without exporting its key. */
#include <stdio.h>
#include <string.h>

#include <openssl/crypto.h>
#include <openssl/pem.h>
#include <openssl/pkcs12.h>
#include <openssl/x509v3.h>

static int is_critical(X509 *leaf, int nid)
{
    int index = X509_get_ext_by_NID(leaf, nid, -1);
    return index >= 0 && X509_EXTENSION_get_critical(X509_get_ext(leaf, index));
}

int main(int argc, char **argv)
{
    char password[66] = {0};
    BIO *bundle_file = NULL, *cert_file = NULL;
    PKCS12 *bundle = NULL;
    EVP_PKEY *key = NULL;
    X509 *leaf = NULL, *public_cert = NULL;
    STACK_OF(X509) *chain = NULL;
    int days = 0, seconds = 0, ok = 0;

    if (argc != 3 || fgets(password, sizeof(password), stdin) == NULL ||
        strlen(password) != 65 || password[64] != '\n')
        goto done;
    password[64] = '\0';

    bundle_file = BIO_new_file(argv[1], "rb");
    cert_file = BIO_new_file(argv[2], "r");
    if (bundle_file == NULL || cert_file == NULL)
        goto done;
    bundle = d2i_PKCS12_bio(bundle_file, NULL);
    public_cert = PEM_read_bio_X509(cert_file, NULL, NULL, NULL);

    if (bundle == NULL || public_cert == NULL ||
        !PKCS12_mac_present(bundle) || !PKCS12_verify_mac(bundle, password, -1) ||
        !PKCS12_parse(bundle, password, &key, &leaf, &chain) ||
        key == NULL || leaf == NULL || sk_X509_num(chain) > 0)
        goto done;

    ok = X509_cmp(leaf, public_cert) == 0 &&
         X509_check_private_key(leaf, key) == 1 &&
         X509_verify(leaf, key) == 1 &&
         X509_NAME_cmp(X509_get_subject_name(leaf), X509_get_issuer_name(leaf)) == 0 &&
         EVP_PKEY_is_a(key, "RSA") && !EVP_PKEY_is_a(key, "RSA-PSS") &&
         EVP_PKEY_get_bits(key) == 3072 &&
         X509_get_signature_nid(leaf) == NID_sha256WithRSAEncryption &&
         is_critical(leaf, NID_basic_constraints) && X509_check_ca(leaf) == 0 &&
         is_critical(leaf, NID_key_usage) && X509_get_key_usage(leaf) == KU_DIGITAL_SIGNATURE &&
         X509_cmp_current_time(X509_get0_notBefore(leaf)) < 0 &&
         X509_cmp_current_time(X509_get0_notAfter(leaf)) > 0 &&
         ASN1_TIME_diff(&days, &seconds, X509_get0_notBefore(leaf), X509_get0_notAfter(leaf)) &&
         days == 90 && seconds <= 1;

done:
    OPENSSL_cleanse(password, sizeof(password));
    sk_X509_pop_free(chain, X509_free);
    X509_free(public_cert);
    X509_free(leaf);
    EVP_PKEY_free(key);
    PKCS12_free(bundle);
    BIO_free(cert_file);
    BIO_free(bundle_file);
    return ok ? 0 : 1;
}
