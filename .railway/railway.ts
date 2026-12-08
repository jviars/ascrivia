/**
 * One Ascrivia circle as Railway Infrastructure as Code: the same three services and bucket the Railway template
 * makes for each circle (deploy/README.md explains the template), and the same as docker-compose.yml
 * on one computer. Use it to stand up a circle from this repository, for testing a change on Railway
 * before a release. From this folder, with Railway's CLI 5.42.1 or newer:
 *
 *   npm install
 *   railway link              # an empty Railway project
 *   railway config plan       # preview
 *   railway config apply      # create or update the services
 *
 * Then, in the dashboard: generate a domain for ascrivia (Settings → Networking, port 8080) before its
 * first deploy finishes, or redeploy auth afterwards, since the sign-in service reads the circle's
 * address once, as it starts. The two secrets are kept with preserve(): set them once in the dashboard
 * (64 hex characters for JWT_SECRET, 32 for POSTGRES_PASSWORD, say from `openssl rand -hex 32`); the
 * template generates them with ${{secret(...)}}. ASCRIVIA_SETUP_CODE (the code that sets up a new
 * circle) is kept the same way: set it once (twelve characters from 0123456789ABCDEFGHJKMNPQRSTVWXYZ,
 * which the template makes with ${{secret(12, "0123456789ABCDEFGHJKMNPQRSTVWXYZ")}}), or leave it unset
 * and the circle makes its setup code from JWT_SECRET. Either way the ascrivia service's Deploy Logs
 * show the setup link while the circle has no owner.
 *
 * Only ascrivia is public. It forwards /auth/v1 to auth over the private network (server.ts), and
 * talks to db directly.
 */
import { bucket, defineRailway, github, group, image, preserve, project, service, volume } from "railway/iac";

// The public repository this builds from; change it to deploy your own fork.
const REPO = "jviars/ascrivia";

export default defineRailway(() => {
  const dbData = volume("db-data");

  // Supabase's Postgres with the roles the sign-in service signs in as (deploy/postgres). Everything a
  // circle writes lives here: writing, images, writing rooms and sign-ins.
  const db = service("db", {
    source: github(REPO, { branch: "main" }),
    rootDirectory: "deploy/postgres",
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile", watchPatterns: ["deploy/postgres/**"] },
    volumeMounts: { "/var/lib/postgresql/data": dbData },
    env: {
      POSTGRES_PASSWORD: preserve(),
      POSTGRES_HOST: "/var/run/postgresql",
      POSTGRES_PORT: "5432",
      PGPORT: "5432",
      POSTGRES_DB: "postgres",
    },
  });
  // Images and books (lib/server/files.ts, docs/deploying.md#images-and-books). A bucket isn't a service, so
  // it doesn't count toward a plan's limit on them. Without it the circle makes one once Railway is connected.
  const files = bucket("files");

  // Railway resolves ${{service.VARIABLE}} inside any value, so connection strings can combine them.
  const dbHost = "${{db.RAILWAY_PRIVATE_DOMAIN}}";
  const dbPassword = "${{db.POSTGRES_PASSWORD}}";

  const app = service("ascrivia", {
    source: github(REPO, { branch: "main" }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "Dockerfile",
      watchPatterns: [
        "app/**",
        "components/**",
        "hooks/**",
        "lib/**",
        "public/**",
        "server/**",
        "server.ts",
        "styles/**",
        "types/**",
        "supabase/migrations/**",
        "scripts/**",
        "Dockerfile",
        "next.config.mjs",
        "package.json",
        "package-lock.json",
        "postcss.config.mjs",
        "tailwind.config.ts",
        "tsconfig.json",
      ],
    },
    healthcheck: "/api/health",
    // A new circle waits for its database and sign-in service, then sets up the database.
    healthcheckTimeout: 600,
    // Writing rooms live in the server's memory: a circle runs exactly one copy of it.
    replicas: 1,
    // Public networking: generate a *.up.railway.app domain for this service (port 8080) in the dashboard.
    env: {
      PORT: "8080",
      // The address people use. Without it the server falls back to RAILWAY_PUBLIC_DOMAIN.
      APP_URL: "https://${{RAILWAY_PUBLIC_DOMAIN}}",
      // The one secret: the keys, sign-in checks and every other signing secret come from it.
      JWT_SECRET: preserve(),
      // The code that sets up a new circle, so a stranger who finds its address first can't claim it.
      ASCRIVIA_SETUP_CODE: preserve(),
      DATABASE_URL: `postgres://postgres:${dbPassword}@${dbHost}:5432/postgres`,
      SUPABASE_AUTH_URL: "http://${{auth.RAILWAY_PRIVATE_DOMAIN}}:9999",
      // The same as healthcheckTimeout, as the template has to say it (its editor has no timeout field).
      RAILWAY_HEALTHCHECK_TIMEOUT_SEC: "600",
      // The bucket above. Railway's buckets name themselves in the address's host (FILES_URL_STYLE's default).
      FILES_BUCKET: "${{files.BUCKET}}",
      FILES_ENDPOINT: "${{files.ENDPOINT}}",
      FILES_ACCESS_KEY_ID: "${{files.ACCESS_KEY_ID}}",
      FILES_SECRET_ACCESS_KEY: "${{files.SECRET_ACCESS_KEY}}",
      FILES_REGION: "${{files.REGION}}",
      // Optional (.env.example): RESEND_API_KEY and EMAIL_FROM for email, ASCRIVIA_ADMIN_IDS.
    },
  });
  const publicUrl = "${{ascrivia.APP_URL}}";
  const jwtSecret = "${{ascrivia.JWT_SECRET}}";

  // Supabase's sign-in service. Nobody signs up on their own: the circle's server makes each account,
  // already confirmed, when the owner sets the circle up or a friend joins by invite, so it needs no
  // email of its own.
  const auth = service("auth", {
    source: image("public.ecr.aws/supabase/gotrue:v2.197.0"),
    env: {
      GOTRUE_API_HOST: "::",
      GOTRUE_API_PORT: "9999",
      API_EXTERNAL_URL: `${publicUrl}/auth/v1`,
      GOTRUE_DB_DRIVER: "postgres",
      GOTRUE_DB_DATABASE_URL: `postgres://supabase_auth_admin:${dbPassword}@${dbHost}:5432/postgres`,
      GOTRUE_SITE_URL: publicUrl,
      GOTRUE_URI_ALLOW_LIST: `${publicUrl}/**`,
      GOTRUE_DISABLE_SIGNUP: "true",
      GOTRUE_EXTERNAL_EMAIL_ENABLED: "true",
      GOTRUE_MAILER_AUTOCONFIRM: "true",
      GOTRUE_MAILER_OTP_EXP: "86400",
      GOTRUE_PASSWORD_MIN_LENGTH: "8",
      GOTRUE_EXTERNAL_PHONE_ENABLED: "false",
      GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED: "false",
      GOTRUE_JWT_SECRET: jwtSecret,
      GOTRUE_JWT_EXP: "3600",
      GOTRUE_JWT_AUD: "authenticated",
      GOTRUE_JWT_ADMIN_ROLES: "service_role",
      GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
    },
  });

  return project("ascrivia", {
    resources: [...group("Database and sign-in", [db, auth, dbData]), app, files],
  });
});
