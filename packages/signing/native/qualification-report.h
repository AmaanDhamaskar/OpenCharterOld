// SPDX-License-Identifier: AGPL-3.0-or-later
#ifndef OPENCHARTER_QUALIFICATION_REPORT_H
#define OPENCHARTER_QUALIFICATION_REPORT_H

#include "cms-qualification.h"

#define OC_QUALIFICATION_REPORT_MAX_BYTES (OC_BUNDLE_MAX_BYTES + 512)

struct oc_public_certificate_der {
    const unsigned char *bytes;
    size_t length;
};

struct oc_qualification_report {
    size_t length;
    unsigned char bytes[OC_QUALIFICATION_REPORT_MAX_BYTES];
    unsigned char sha256[OC_SEAL_FINGERPRINT_BYTES];
};

/* Write the T103 frame for an ordered set of opaque DER values. Return the
 * exact written length, or zero without writing. Input and output cannot alias. */
size_t oc_frame_certificate_set(const struct oc_public_certificate_der *certificates,
                                size_t count, unsigned char *output, size_t capacity);

/* Private offline qualification only. The caller enforces runtime and process
 * isolation and supplies independent time and leaf pin. Inputs are read once
 * into owned snapshots and must stay stable during the copy. They are borrowed,
 * cannot alias output, and remain the caller's responsibility to clear.
 * On success keep the exact report bytes and digest in protected custody.
 * On denial the result is zeroed and the OpenSSL error queue is cleared. */
int oc_build_qualification_report(const unsigned char *data, size_t length,
                                  const char *password, size_t password_length,
                                  time_t evaluation_time, enum oc_pdf_seal_profile profile,
                                  const unsigned char *pin, size_t pin_length,
                                  struct oc_qualification_report *output);

#endif
