/* dlopen for a WebAssembly build, which has no shared libraries: the only
   plugin it knows is GCC's LTO plugin, linked into the program itself.
   bfd and ld are compiled with dlopen and friends renamed to these.  */

#include <stddef.h>
#include <string.h>

int onload (void *);

static int lto_plugin;
static const char *error;

void *
wasm_dlopen (const char *file, int mode)
{
  const char *name = strrchr (file, '/');
  (void) mode;
  name = name ? name + 1 : file;
  if (strncmp (name, "liblto_plugin", 13) == 0)
    {
      error = NULL;
      return &lto_plugin;
    }
  error = "this WebAssembly build has the LTO plugin only";
  return NULL;
}

void *
wasm_dlsym (void *handle, const char *symbol)
{
  if (handle == &lto_plugin && strcmp (symbol, "onload") == 0)
    return (void *) onload;
  error = "no such symbol";
  return NULL;
}

int
wasm_dlclose (void *handle)
{
  (void) handle;
  return 0;
}

const char *
wasm_dlerror (void)
{
  const char *message = error;
  error = NULL;
  return message;
}
