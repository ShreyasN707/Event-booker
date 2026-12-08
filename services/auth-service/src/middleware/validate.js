function validate(schema, source = 'body') {
  return (req, _res, next) => {
    const parsed = schema.parse(req[source]);
    req.validated = req.validated || {};
    req.validated[source] = parsed;
    next();
  };
}

module.exports = validate;
