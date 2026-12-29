import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.Collections;

public final class SignApk {
    public static void main(String[] args) throws Exception {
        char[] secret = new String(Files.readAllBytes(Paths.get(args[3])), StandardCharsets.UTF_8).trim().toCharArray();
        KeyStore store = KeyStore.getInstance("PKCS12");
        try (InputStream stream = Files.newInputStream(Paths.get(args[2]))) { store.load(stream, secret); }
        PrivateKey key = (PrivateKey) store.getKey("moxu", secret);
        Arrays.fill(secret, '\0');
        X509Certificate certificate = (X509Certificate) store.getCertificate("moxu");
        ApkSigner.SignerConfig config = new ApkSigner.SignerConfig.Builder("MOXU", key, Collections.singletonList(certificate)).build();
        File output = new File(args[1]);
        new ApkSigner.Builder(Collections.singletonList(config)).setInputApk(new File(args[0])).setOutputApk(output).setMinSdkVersion(26).build().sign();
        ApkVerifier.Result result = new ApkVerifier.Builder(output).setMinCheckedPlatformVersion(26).build().verify();
        if (!result.isVerified() || !result.isVerifiedUsingV2Scheme()) throw new IllegalStateException(result.getErrors().toString());
        System.out.println("APK signature verified (v2, v3=" + result.isVerifiedUsingV3Scheme() + ")");
    }
}
